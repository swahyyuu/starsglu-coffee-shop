import crypto from 'node:crypto';
import argon2 from 'argon2';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import {
  adminTotpConfirmRequestSchema,
  PHONE_ID_REGEX,
  staffRoleSchema,
  TOTP_BACKUP_CODE_COUNT,
  TOTP_CHALLENGE_TTL_SECONDS,
  TOTP_LOCKOUT_SECONDS,
  TOTP_MAX_FAILED_ATTEMPTS,
  updateStaffRequestSchema,
  updateStaffRoleRequestSchema,
  updateStaffStatusRequestSchema,
  STAFF_AUDIT_FILTER_RAW_ACTION,
  USERNAME_REGEX,
  uuidSchema,
  validatePasswordStrength,
  verifyOtpRequestSchema,
  type AdminTotpSetupResponse,
  type DeleteStaffResponse,
  type PaginatedStaffAuditResponse,
  type StaffAuditLogDto,
  type StaffUserDto,
  type TotpSetupVerifyResponse,
} from '@starsglu/contracts';
import { buildAuditWhere, parseAuditHistoryQuery } from '../../infra/auditFilters.js';
import { getOtpPepper } from '../../infra/config.js';
import { withTransaction } from '../../infra/db.js';
import { AppError } from '../../infra/errors.js';
import type { Mailer } from '../../infra/mailer.js';
import {
  mapStaffUserRow,
  revokeAllUserSessions,
  type StaffUserRow,
} from './auth.guard.js';
import { totpFailedRedisKey } from './auth.service.js';
import { recordStaffAuditLog } from './staffAudit.js';
import {
  buildOtpAuthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateBackupRecoveryCodes,
  generateTotpQrDataUrl,
  generateTotpSecret,
  hashBackupCode,
  verifyTotpCode,
} from './totp.service.js';

const STAFF_OTP_TTL_SECONDS = 600;
const STAFF_OTP_RESEND_COOLDOWN_SECONDS = 60;
const STAFF_OTP_MAX_ATTEMPTS = 5;

const createStaffProfileFieldsSchema = z.object({
  email: z.string().trim().email(),
  phone_number: z.string().trim().regex(PHONE_ID_REGEX),
  username: z.string().trim().regex(USERNAME_REGEX),
  full_name: z.string().trim().min(1, 'Full Name is required.').max(120),
  role: staffRoleSchema,
});

function assertActorCanManageTarget(actor: StaffUserDto, target: Pick<StaffUserRow, 'role'>): void {
  if (target.role === 'DEVELOPER' && actor.role !== 'DEVELOPER') {
    throw new AppError(
      403,
      'FORBIDDEN',
      'ADMIN accounts cannot modify or reset DEVELOPER accounts.',
    );
  }
}

function generateSixDigitOtp(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

function hashOtp(otp: string): string {
  return crypto
    .createHash('sha256')
    .update(`${otp}${getOtpPepper()}`)
    .digest('hex');
}

function constantTimeHexEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

function assertValidStaffId(id: string): string {
  const parsed = uuidSchema.safeParse(id);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid staff ID.');
  }
  return parsed.data;
}

function otpKeys(userId: string) {
  return {
    hashKey: `staff:otp:${userId}`,
    attemptsKey: `staff:otp:attempts:${userId}`,
    cooldownKey: `staff:otp:cooldown:${userId}`,
  };
}

interface StaffAuditRow {
  id: string;
  staff_id: string | null;
  target_username: string;
  actor_user_id: string | null;
  actor_username: string;
  actor_full_name: string;
  actor_role: string;
  action: string;
  summary: string;
  created_at: Date | string;
}

const STAFF_PUBLIC_COLUMNS = `id, username, email, phone_number, full_name, role, status, email_verified_at, created_at, totp_enabled, totp_enrolled_at`;

const ACTOR_FULL_NAME_SQL = `COALESCE(NULLIF(BTRIM(l.actor_full_name), ''), su.full_name, l.actor_username)`;

export async function listStaffAuditLogs(
  pool: Pool,
  rawQuery?: unknown,
): Promise<PaginatedStaffAuditResponse> {
  const filter = parseAuditHistoryQuery(rawQuery);
  const values: unknown[] = [];
  const extra: string[] = [];
  if (filter.action !== 'ALL') {
    const raw = STAFF_AUDIT_FILTER_RAW_ACTION[filter.action];
    values.push(raw.action);
    extra.push(`l.action = $${values.length}`);
    if (raw.summaryEndsWith) {
      values.push(raw.summaryEndsWith);
      extra.push(`RIGHT(l.summary, LENGTH($${values.length})) = $${values.length}`);
    }
  }
  const whereClause = buildAuditWhere(
    {
      timestamp: 'l.created_at',
      actorUsername: 'l.actor_username',
      actorFullName: ACTOR_FULL_NAME_SQL,
    },
    filter,
    values,
    extra,
  );

  const countRes = await pool.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM staff_audit_logs l
     LEFT JOIN staff_users su ON su.id = l.actor_user_id ${whereClause}`,
    values,
  );
  const total = countRes.rows[0]?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / filter.pageSize));

  const limitParam = `$${values.length + 1}`;
  const offsetParam = `$${values.length + 2}`;
  const result = await pool.query<StaffAuditRow>(
    `SELECT l.id, l.staff_id, l.target_username, l.actor_user_id, l.actor_username,
            ${ACTOR_FULL_NAME_SQL} AS actor_full_name,
            l.actor_role, l.action, l.summary, l.created_at
     FROM staff_audit_logs l
     LEFT JOIN staff_users su ON su.id = l.actor_user_id
     ${whereClause}
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT ${limitParam} OFFSET ${offsetParam}`,
    [...values, filter.pageSize, filter.offset],
  );

  const items: StaffAuditLogDto[] = result.rows.map((row) => ({
    id: row.id,
    staff_id: row.staff_id,
    target_username: row.target_username,
    actor_user_id: row.actor_user_id,
    actor_username: row.actor_username,
    actor_full_name: row.actor_full_name,
    actor_role: row.actor_role,
    action: row.action,
    summary: row.summary,
    created_at:
      row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString(),
  }));

  return {
    items,
    page: filter.page,
    page_size: filter.pageSize,
    total,
    total_pages: totalPages,
  };
}

export async function listStaffUsers(pool: Pool): Promise<StaffUserDto[]> {
  const result = await pool.query<StaffUserRow>(
    `SELECT ${STAFF_PUBLIC_COLUMNS}
     FROM staff_users
     ORDER BY created_at ASC`,
  );
  return result.rows.map(mapStaffUserRow);
}

export async function createStaffUser(
  pool: Pool,
  redis: Redis,
  mailer: Mailer,
  actor: StaffUserDto,
  rawBody: unknown,
): Promise<StaffUserDto> {
  if (!rawBody || typeof rawBody !== 'object') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request body is required.');
  }

  const body = rawBody as Record<string, unknown>;
  const password = typeof body.password === 'string' ? body.password : '';
  const retypePassword = typeof body.retype_password === 'string' ? body.retype_password : '';

  if (!password || !retypePassword) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Password and retype_password are required.');
  }
  if (password !== retypePassword) {
    throw new AppError(400, 'PASSWORD_MISMATCH', 'Password and Retype Password must match.');
  }
  if (!validatePasswordStrength(password).valid) {
    throw new AppError(
      400,
      'WEAK_PASSWORD',
      'Password must be >= 10 chars with uppercase, lowercase, digit, and symbol.',
    );
  }

  const parsedFields = createStaffProfileFieldsSchema.safeParse(body);
  if (!parsedFields.success) {
    const firstIssue = parsedFields.error.issues[0];
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      firstIssue?.message ?? 'Invalid staff onboarding details.',
      { issues: parsedFields.error.issues },
    );
  }

  const { email, phone_number, username, full_name, role } = parsedFields.data;
  if (role === 'DEVELOPER' && actor.role !== 'DEVELOPER') {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only DEVELOPER accounts can create DEVELOPER accounts.',
    );
  }
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  const otp = generateSixDigitOtp();
  const otpHash = hashOtp(otp);

  let createdUserId: string | null = null;
  try {
    const created = await withTransaction(pool, async (client) => {
      const insertRes = await client.query<StaffUserRow>(
        `INSERT INTO staff_users (
           username, email, phone_number, full_name, role, password_hash, status
         ) VALUES ($1, $2, $3, $4, $5, $6, 'PENDING_EMAIL_VERIFICATION')
         RETURNING ${STAFF_PUBLIC_COLUMNS}`,
        [username, email.toLowerCase(), phone_number, full_name, role, passwordHash],
      );
      const row = insertRes.rows[0]!;
      createdUserId = row.id;

      const keys = otpKeys(row.id);
      await redis.set(keys.hashKey, otpHash, 'EX', STAFF_OTP_TTL_SECONDS);
      await redis.set(keys.attemptsKey, '0', 'EX', STAFF_OTP_TTL_SECONDS);
      await redis.set(keys.cooldownKey, '1', 'EX', STAFF_OTP_RESEND_COOLDOWN_SECONDS);

      await mailer.sendStaffOtpEmail(row.email, row.username, otp);
      await recordStaffAuditLog(client, {
        staffId: row.id,
        targetUsername: row.username,
        actor,
        action: 'STAFF_CREATED_PENDING_OTP',
        summary: `Created ${row.role} account ${row.username} (${row.email}); dispatched 6-digit Email OTP.`,
      });
      return mapStaffUserRow(row);
    });

    return created;
  } catch (err) {
    if (createdUserId) {
      const keys = otpKeys(createdUserId);
      await redis.del(keys.hashKey, keys.attemptsKey, keys.cooldownKey).catch(() => {});
    }

    const pgErr = err as { code?: string; constraint?: string };
    if (pgErr.code === '23505') {
      if (pgErr.constraint?.includes('email')) {
        throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'A staff account with this email already exists.');
      }
      throw new AppError(409, 'USERNAME_ALREADY_EXISTS', 'A staff account with this username already exists.');
    }
    throw err;
  }
}

export async function verifyStaffOtp(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  rawStaffId: string,
  rawBody: unknown,
): Promise<StaffUserDto> {
  const staffId = assertValidStaffId(rawStaffId);
  const parsedBody = verifyOtpRequestSchema.safeParse(rawBody);
  if (!parsedBody.success) {
    throw new AppError(400, 'INVALID_OTP_FORMAT', 'OTP must be a 6-digit numeric code.');
  }

  const userRes = await pool.query<StaffUserRow>(
    `SELECT ${STAFF_PUBLIC_COLUMNS}
     FROM staff_users
     WHERE id = $1`,
    [staffId],
  );
  const userRow = userRes.rows[0];
  if (!userRow) {
    throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff user not found.');
  }
  assertActorCanManageTarget(actor, userRow);
  if (userRow.status === 'ACTIVE') {
    throw new AppError(409, 'ALREADY_VERIFIED', 'Staff account is already verified and active.');
  }
  if (userRow.status === 'DEACTIVATED') {
    throw new AppError(409, 'ACCOUNT_DEACTIVATED', 'Deactivated staff account cannot be verified.');
  }

  const keys = otpKeys(staffId);
  const attempts = Number((await redis.get(keys.attemptsKey)) ?? '0');
  if (attempts >= STAFF_OTP_MAX_ATTEMPTS) {
    throw new AppError(
      429,
      'OTP_MAX_ATTEMPTS',
      'Maximum OTP verification attempts exceeded. Please resend a new code.',
    );
  }

  const storedHash = await redis.get(keys.hashKey);
  if (!storedHash) {
    throw new AppError(400, 'OTP_EXPIRED', 'OTP code has expired. Please resend a new code.');
  }

  const incomingHash = hashOtp(parsedBody.data.otp_code);
  if (!constantTimeHexEquals(incomingHash, storedHash)) {
    const nextAttempts = await redis.incr(keys.attemptsKey);
    await redis.expire(keys.attemptsKey, STAFF_OTP_TTL_SECONDS);
    throw new AppError(400, 'INVALID_OTP', 'Incorrect 6-digit verification code.', {
      attempts_remaining: Math.max(0, STAFF_OTP_MAX_ATTEMPTS - nextAttempts),
    });
  }

  const updated = await pool.query<StaffUserRow>(
    `UPDATE staff_users
     SET status = 'ACTIVE', email_verified_at = NOW(), updated_at = NOW()
     WHERE id = $1
     RETURNING ${STAFF_PUBLIC_COLUMNS}`,
    [staffId],
  );

  await redis.del(keys.hashKey, keys.attemptsKey, keys.cooldownKey);
  await recordStaffAuditLog(pool, {
    staffId,
    targetUsername: userRow.username,
    actor,
    action: 'STAFF_EMAIL_OTP_VERIFIED',
    summary: `Verified Email OTP for ${userRow.username}; status set to ACTIVE.`,
  });
  return mapStaffUserRow(updated.rows[0]!);
}

export async function resendStaffOtp(
  pool: Pool,
  redis: Redis,
  mailer: Mailer,
  actor: StaffUserDto,
  rawStaffId: string,
): Promise<{ sent: boolean; cooldown_seconds: number }> {
  const staffId = assertValidStaffId(rawStaffId);
  const userRes = await pool.query<StaffUserRow>(
    `SELECT ${STAFF_PUBLIC_COLUMNS}
     FROM staff_users
     WHERE id = $1`,
    [staffId],
  );
  const userRow = userRes.rows[0];
  if (!userRow) {
    throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff user not found.');
  }
  assertActorCanManageTarget(actor, userRow);
  if (userRow.status !== 'PENDING_EMAIL_VERIFICATION') {
    throw new AppError(
      409,
      'ALREADY_VERIFIED',
      'OTP resend is only available for pending staff accounts.',
    );
  }

  const keys = otpKeys(staffId);
  const inCooldown = await redis.exists(keys.cooldownKey);
  if (inCooldown === 1) {
    const ttl = await redis.ttl(keys.cooldownKey);
    throw new AppError(
      429,
      'OTP_RESEND_COOLDOWN',
      'Please wait before requesting another verification OTP.',
      { retry_after_seconds: ttl > 0 ? ttl : STAFF_OTP_RESEND_COOLDOWN_SECONDS },
    );
  }

  const otp = generateSixDigitOtp();
  const otpHash = hashOtp(otp);

  await redis.set(keys.hashKey, otpHash, 'EX', STAFF_OTP_TTL_SECONDS);
  await redis.set(keys.attemptsKey, '0', 'EX', STAFF_OTP_TTL_SECONDS);
  await redis.set(keys.cooldownKey, '1', 'EX', STAFF_OTP_RESEND_COOLDOWN_SECONDS);

  await mailer.sendStaffOtpEmail(userRow.email, userRow.username, otp);
  await recordStaffAuditLog(pool, {
    staffId,
    targetUsername: userRow.username,
    actor,
    action: 'STAFF_OTP_RESENT',
    summary: `Re-sent 6-digit Email OTP to ${userRow.email}.`,
  });
  return { sent: true, cooldown_seconds: STAFF_OTP_RESEND_COOLDOWN_SECONDS };
}

export async function resetStaffPassword(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  rawStaffId: string,
  rawBody: unknown,
): Promise<{ ok: true }> {
  const staffId = assertValidStaffId(rawStaffId);
  if (!rawBody || typeof rawBody !== 'object') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Password and retype_password are required.');
  }

  const body = rawBody as Record<string, unknown>;
  const password = typeof body.password === 'string' ? body.password : '';
  const retypePassword = typeof body.retype_password === 'string' ? body.retype_password : '';

  if (!password || !retypePassword) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Password and Retype Password are required.');
  }
  if (password !== retypePassword) {
    throw new AppError(400, 'PASSWORD_MISMATCH', 'Password and Retype Password must match.');
  }
  if (!validatePasswordStrength(password).valid) {
    throw new AppError(
      400,
      'WEAK_PASSWORD',
      'Password must be >= 10 chars with uppercase, lowercase, digit, and symbol.',
    );
  }

  const existing = await pool.query<Pick<StaffUserRow, 'id' | 'username' | 'role'>>(
    `SELECT id, username, role FROM staff_users WHERE id = $1`,
    [staffId],
  );
  const target = existing.rows[0];
  if (!target) {
    throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff user not found.');
  }
  assertActorCanManageTarget(actor, target);

  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  await pool.query(
    `UPDATE staff_users SET password_hash = $1, updated_at = NOW() WHERE id = $2`,
    [passwordHash, staffId],
  );

  await revokeAllUserSessions(redis, staffId);
  await recordStaffAuditLog(pool, {
    staffId,
    targetUsername: target.username,
    actor,
    action: 'STAFF_PASSWORD_RESET',
    summary: `Reset password for ${target.username} (${target.role}).`,
  });
  return { ok: true };
}

export async function updateStaffStatus(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  rawStaffId: string,
  rawBody: unknown,
): Promise<StaffUserDto> {
  const staffId = assertValidStaffId(rawStaffId);
  const parsed = updateStaffStatusRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Status must be ACTIVE or DEACTIVATED.');
  }

  if (staffId === actor.id && parsed.data.status === 'DEACTIVATED') {
    throw new AppError(
      409,
      'CANNOT_SELF_DEACTIVATE',
      'You cannot deactivate your own active Admin account.',
    );
  }

  const existingRes = await pool.query<StaffUserRow>(
    `SELECT ${STAFF_PUBLIC_COLUMNS}
     FROM staff_users
     WHERE id = $1`,
    [staffId],
  );
  const existing = existingRes.rows[0];
  if (!existing) {
    throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff user not found.');
  }
  assertActorCanManageTarget(actor, existing);

  if (existing.status === 'PENDING_EMAIL_VERIFICATION' && parsed.data.status === 'ACTIVE') {
    throw new AppError(
      409,
      'EMAIL_NOT_VERIFIED',
      'Cannot activate a pending staff account before Email OTP verification.',
    );
  }

  const updated = await pool.query<StaffUserRow>(
    `UPDATE staff_users
     SET status = $1, updated_at = NOW()
     WHERE id = $2
     RETURNING ${STAFF_PUBLIC_COLUMNS}`,
    [parsed.data.status, staffId],
  );

  if (parsed.data.status === 'DEACTIVATED') {
    await revokeAllUserSessions(redis, staffId);
  }

  await recordStaffAuditLog(pool, {
    staffId,
    targetUsername: existing.username,
    actor,
    action: 'STAFF_STATUS_CHANGED',
    summary: `Updated ${existing.username} status from ${existing.status} to ${parsed.data.status}.`,
  });

  return mapStaffUserRow(updated.rows[0]!);
}

export async function updateStaffRole(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  rawStaffId: string,
  rawBody: unknown,
): Promise<StaffUserDto> {
  const staffId = assertValidStaffId(rawStaffId);
  const parsed = updateStaffRoleRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid staff role.');
  }

  const existingRes = await pool.query<StaffUserRow>(
    `SELECT ${STAFF_PUBLIC_COLUMNS}
     FROM staff_users
     WHERE id = $1`,
    [staffId],
  );
  const existing = existingRes.rows[0];
  if (!existing) {
    throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff user not found.');
  }
  assertActorCanManageTarget(actor, existing);

  if (parsed.data.role === 'DEVELOPER' && actor.role !== 'DEVELOPER') {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only DEVELOPER accounts can assign the DEVELOPER role.',
    );
  }

  if (staffId === actor.id && parsed.data.role !== existing.role) {
    throw new AppError(409, 'CANNOT_SELF_DEMOTE', 'You cannot change your own active role.');
  }

  const updated = await pool.query<StaffUserRow>(
    `UPDATE staff_users
     SET role = $1, updated_at = NOW()
     WHERE id = $2
     RETURNING ${STAFF_PUBLIC_COLUMNS}`,
    [parsed.data.role, staffId],
  );
  const saved = updated.rows[0]!;

  if (existing.role !== saved.role) {
    await revokeAllUserSessions(redis, staffId);
  }

  await recordStaffAuditLog(pool, {
    staffId,
    targetUsername: existing.username,
    actor,
    action: 'STAFF_ROLE_CHANGED',
    summary: `Changed ${existing.username} role from ${existing.role} to ${parsed.data.role}.`,
  });

  return mapStaffUserRow(saved);
}

function adminTotpSetupKey(setupToken: string): string {
  return `auth:admin-totp:setup:${setupToken}`;
}

export async function updateStaffUser(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  rawStaffId: string,
  rawBody: unknown,
): Promise<StaffUserDto> {
  const staffId = assertValidStaffId(rawStaffId);
  const parsed = updateStaffRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid staff account update details.',
      { issues: parsed.error.issues },
    );
  }

  const { email, phone_number, full_name, role } = parsed.data;
  const normalizedEmail = email.toLowerCase();

  try {
    const { user, roleChanged } = await withTransaction(pool, async (client) => {
      const existingRes = await client.query<StaffUserRow>(
        `SELECT ${STAFF_PUBLIC_COLUMNS}
         FROM staff_users
         WHERE id = $1
         FOR UPDATE`,
        [staffId],
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff user not found.');
      }
      assertActorCanManageTarget(actor, existing);

      const nextRole = role ?? existing.role;
      if (nextRole === 'DEVELOPER' && actor.role !== 'DEVELOPER') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only DEVELOPER accounts can assign the DEVELOPER role.',
        );
      }
      if (staffId === actor.id && nextRole !== existing.role) {
        throw new AppError(409, 'CANNOT_SELF_DEMOTE', 'You cannot change your own active role.');
      }

      const upd = await client.query<StaffUserRow>(
        `UPDATE staff_users
         SET email = $2,
             phone_number = $3,
             full_name = $4,
             role = $5,
             updated_at = NOW()
         WHERE id = $1
         RETURNING ${STAFF_PUBLIC_COLUMNS}`,
        [staffId, normalizedEmail, phone_number, full_name, nextRole],
      );
      const saved = upd.rows[0]!;

      const changes: string[] = [];
      if (existing.full_name !== saved.full_name) {
        changes.push(`full name "${existing.full_name}" -> "${saved.full_name}"`);
      }
      if (existing.email !== saved.email) {
        changes.push(`email ${existing.email} -> ${saved.email}`);
      }
      if (existing.phone_number !== saved.phone_number) {
        changes.push(`phone ${existing.phone_number} -> ${saved.phone_number}`);
      }

      if (changes.length > 0) {
        await recordStaffAuditLog(client, {
          staffId: saved.id,
          targetUsername: saved.username,
          actor,
          action: 'STAFF_PROFILE_UPDATED',
          summary: `Updated account @${saved.username}: ${changes.join(', ')}.`,
        });
      }
      const hasRoleChanged = existing.role !== saved.role;
      if (hasRoleChanged) {
        await recordStaffAuditLog(client, {
          staffId: saved.id,
          targetUsername: saved.username,
          actor,
          action: 'STAFF_ROLE_CHANGED',
          summary: `Changed ${saved.username} role from ${existing.role} to ${saved.role}.`,
        });
      }

      return { user: mapStaffUserRow(saved), roleChanged: hasRoleChanged };
    });

    if (roleChanged) {
      await revokeAllUserSessions(redis, staffId);
    }
    return user;
  } catch (err) {
    const pgErr = err as { code?: string; constraint?: string };
    if (pgErr.code === '23505' && pgErr.constraint?.includes('email')) {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'A staff account with this email already exists.');
    }
    throw err;
  }
}

export async function initiateStaffTotpSetup(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  rawStaffId: string,
): Promise<AdminTotpSetupResponse> {
  const staffId = assertValidStaffId(rawStaffId);
  const res = await pool.query<StaffUserRow>(
    `SELECT ${STAFF_PUBLIC_COLUMNS}
     FROM staff_users
     WHERE id = $1`,
    [staffId],
  );
  const target = res.rows[0];
  if (!target) {
    throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff user not found.');
  }
  assertActorCanManageTarget(actor, target);

  if (target.status !== 'ACTIVE') {
    throw new AppError(
      409,
      'ACCOUNT_NOT_ACTIVE',
      'Only ACTIVE staff accounts can enable Google Authenticator 2FA.',
    );
  }
  if (target.totp_enabled) {
    throw new AppError(409, 'TOTP_ALREADY_ENABLED', '2FA is already enabled for this account.');
  }

  const pendingSecret = generateTotpSecret();
  const otpauthUrl = buildOtpAuthUri(target.username, pendingSecret);
  const qrCodeDataUrl = generateTotpQrDataUrl(otpauthUrl);
  const setupToken = crypto.randomBytes(32).toString('hex');
  const encryptedPendingSecret = encryptTotpSecret(pendingSecret, target.id);

  await redis.set(
    adminTotpSetupKey(setupToken),
    JSON.stringify({
      targetUserId: target.id,
      actorUserId: actor.id,
      pendingSecret: encryptedPendingSecret,
    }),
    'EX',
    TOTP_CHALLENGE_TTL_SECONDS,
  );

  return {
    setup_token: setupToken,
    expires_in_seconds: TOTP_CHALLENGE_TTL_SECONDS,
    qr_code_data_url: qrCodeDataUrl,
  };
}

export async function confirmStaffTotpSetup(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  rawStaffId: string,
  rawBody: unknown,
): Promise<TotpSetupVerifyResponse> {
  const staffId = assertValidStaffId(rawStaffId);
  const parsed = adminTotpConfirmRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(
      400,
      'INVALID_TOTP_FORMAT',
      'Valid setup_token and 6-digit Google Authenticator code are required.',
    );
  }

  const setupRaw = await redis.get(adminTotpSetupKey(parsed.data.setup_token));
  if (!setupRaw) {
    throw new AppError(
      401,
      'TOTP_CHALLENGE_EXPIRED',
      '2FA QR setup session has expired. Please reopen Setup / Enable 2FA.',
    );
  }

  let setupData: { targetUserId?: string; actorUserId?: string; pendingSecret?: string } | null = null;
  try {
    setupData = JSON.parse(setupRaw) as {
      targetUserId?: string;
      actorUserId?: string;
      pendingSecret?: string;
    };
  } catch {
    setupData = null;
  }

  if (
    !setupData ||
    setupData.targetUserId !== staffId ||
    (setupData.actorUserId && setupData.actorUserId !== actor.id) ||
    !setupData.pendingSecret
  ) {
    throw new AppError(
      401,
      'TOTP_CHALLENGE_EXPIRED',
      'Invalid 2FA setup token for this staff account.',
    );
  }

  const plainPendingSecret = decryptTotpSecret(setupData.pendingSecret, staffId);

  const failKey = totpFailedRedisKey(staffId);
  const currentFails = Number((await redis.get(failKey)) ?? '0');
  if (currentFails >= TOTP_MAX_FAILED_ATTEMPTS) {
    throw new AppError(
      429,
      'TOTP_LOCKED',
      'Too many failed 2FA attempts. Please wait 5 minutes before trying again.',
    );
  }

  if (!verifyTotpCode(plainPendingSecret, parsed.data.totp_code)) {
    const nextFails = await redis.incr(failKey);
    if (nextFails === 1) {
      await redis.expire(failKey, TOTP_LOCKOUT_SECONDS);
    }
    if (nextFails >= TOTP_MAX_FAILED_ATTEMPTS) {
      await redis.del(adminTotpSetupKey(parsed.data.setup_token));
      throw new AppError(
        429,
        'TOTP_LOCKED',
        'Too many failed 2FA attempts. Please wait 5 minutes before trying again.',
      );
    }
    throw new AppError(400, 'INVALID_TOTP_CODE', 'Incorrect 6-digit Google Authenticator code.', {
      attempts_remaining: Math.max(0, TOTP_MAX_FAILED_ATTEMPTS - nextFails),
    });
  }

  const backupCodes = generateBackupRecoveryCodes(TOTP_BACKUP_CODE_COUNT);
  const backupHashes = backupCodes.map(hashBackupCode);

  const savedUser = await withTransaction(pool, async (client) => {
    const existingRes = await client.query<StaffUserRow>(
      `SELECT ${STAFF_PUBLIC_COLUMNS}
       FROM staff_users
       WHERE id = $1
       FOR UPDATE`,
      [staffId],
    );
    const target = existingRes.rows[0];
    if (!target) {
      throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff user not found.');
    }
    assertActorCanManageTarget(actor, target);
    if (target.status !== 'ACTIVE') {
      throw new AppError(409, 'ACCOUNT_NOT_ACTIVE', 'Only ACTIVE staff accounts can enable 2FA.');
    }
    if (target.totp_enabled) {
      throw new AppError(409, 'TOTP_ALREADY_ENABLED', '2FA is already enabled for this account.');
    }

    const consumed = await redis.del(adminTotpSetupKey(parsed.data.setup_token));
    if (consumed !== 1) {
      throw new AppError(
        401,
        'TOTP_CHALLENGE_EXPIRED',
        '2FA QR setup session has already been used or expired.',
      );
    }

    const encryptedSecret = encryptTotpSecret(plainPendingSecret, staffId);
    const upd = await client.query<StaffUserRow>(
      `UPDATE staff_users
       SET totp_secret = $2,
           totp_enabled = TRUE,
           totp_enrolled_at = NOW(),
           totp_backup_codes_hash = $3::jsonb,
           updated_at = NOW()
       WHERE id = $1
       RETURNING ${STAFF_PUBLIC_COLUMNS}`,
      [staffId, encryptedSecret, JSON.stringify(backupHashes)],
    );
    const saved = upd.rows[0]!;

    await recordStaffAuditLog(client, {
      staffId: saved.id,
      targetUsername: saved.username,
      actor,
      action: 'TOTP_ENROLLED',
      summary: `Enabled Google Authenticator 2FA for @${saved.username} (${saved.role}); generated ${TOTP_BACKUP_CODE_COUNT} backup recovery codes.`,
    });

    return mapStaffUserRow(saved);
  });

  await redis.del(failKey);
  return {
    user: savedUser,
    backup_codes: backupCodes,
  };
}

export async function resetStaffTotp(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  rawStaffId: string,
): Promise<StaffUserDto> {
  const staffId = assertValidStaffId(rawStaffId);

  const updated = await withTransaction(pool, async (client) => {
    const existingRes = await client.query<StaffUserRow>(
      `SELECT ${STAFF_PUBLIC_COLUMNS}
       FROM staff_users
       WHERE id = $1
       FOR UPDATE`,
      [staffId],
    );
    const target = existingRes.rows[0];
    if (!target) {
      throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff user not found.');
    }

    assertActorCanManageTarget(actor, target);

    const upd = await client.query<StaffUserRow>(
      `UPDATE staff_users
       SET totp_secret = NULL,
           totp_enabled = FALSE,
           totp_enrolled_at = NULL,
           totp_backup_codes_hash = '[]'::jsonb,
           updated_at = NOW()
       WHERE id = $1
       RETURNING ${STAFF_PUBLIC_COLUMNS}`,
      [staffId],
    );

    await recordStaffAuditLog(client, {
      staffId,
      targetUsername: target.username,
      actor,
      action: 'TOTP_RESET_BY_ADMIN',
      summary: `Reset Google Authenticator 2FA for @${target.username} (${target.role}); cleared secret & backup codes and revoked active sessions.`,
    });

    return mapStaffUserRow(upd.rows[0]!);
  });

  await revokeAllUserSessions(redis, staffId);
  await redis.del(`auth:totp:failed:${staffId}`).catch(() => {});

  return updated;
}

export async function deleteStaffUser(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  rawStaffId: string,
): Promise<DeleteStaffResponse> {
  const staffId = assertValidStaffId(rawStaffId);

  if (staffId === actor.id) {
    throw new AppError(
      400,
      'CANNOT_DELETE_SELF',
      'You cannot delete your own active account.',
    );
  }

  const deleted = await withTransaction(pool, async (client) => {
    const existingRes = await client.query<StaffUserRow>(
      `SELECT id, username, email, phone_number, full_name, role, status, email_verified_at, created_at
       FROM staff_users
       WHERE id = $1
       FOR UPDATE`,
      [staffId],
    );
    const target = existingRes.rows[0];
    if (!target) {
      throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff user not found.');
    }

    assertActorCanManageTarget(actor, target);

    if (target.role === 'DEVELOPER' && target.status === 'ACTIVE') {
      const devCountRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM staff_users
         WHERE role = 'DEVELOPER' AND status = 'ACTIVE'`,
      );
      if ((devCountRes.rows[0]?.cnt ?? 0) <= 1) {
        throw new AppError(
          409,
          'LAST_DEVELOPER',
          'Cannot delete the final active DEVELOPER account.',
        );
      }
    }

    // Preserve historical username & full name snapshots before ON DELETE SET NULL clears actor_user_id/cashier_user_id
    await client.query(
      `UPDATE order_audit_logs
       SET actor_username_snapshot = COALESCE(actor_username_snapshot, $2),
           actor_full_name = COALESCE(NULLIF(BTRIM(actor_full_name), ''), $3)
       WHERE actor_user_id = $1`,
      [staffId, target.username, target.full_name],
    );
    await client.query(
      `UPDATE invoices
       SET cashier_username_snapshot = COALESCE(cashier_username_snapshot, $2)
       WHERE cashier_user_id = $1`,
      [staffId, target.username],
    );
    await client.query(
      `UPDATE product_audit_logs
       SET actor_username_snapshot = COALESCE(actor_username_snapshot, $2)
       WHERE actor_user_id = $1`,
      [staffId, target.username],
    );
    await client.query(
      `UPDATE sales_report_export_logs
       SET actor_username_snapshot = COALESCE(actor_username_snapshot, $2),
           actor_full_name = COALESCE(NULLIF(BTRIM(actor_full_name), ''), $3)
       WHERE actor_user_id = $1`,
      [staffId, target.username, target.full_name],
    );

    await client.query(`DELETE FROM staff_users WHERE id = $1`, [staffId]);

    await recordStaffAuditLog(client, {
      staffId: null,
      targetUsername: target.username,
      actor,
      action: 'STAFF_DELETED',
      summary: `Deleted ${target.role} account @${target.username} (${target.email}); historical audit & invoice snapshots preserved.`,
    });

    return {
      deleted: true as const,
      id: target.id,
      username: target.username,
    };
  });

  await revokeAllUserSessions(redis, staffId);
  const keys = otpKeys(staffId);
  await redis.del(keys.hashKey, keys.attemptsKey, keys.cooldownKey).catch(() => {});

  return deleted;
}
