import crypto from 'node:crypto';
import argon2 from 'argon2';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import {
  PHONE_ID_REGEX,
  staffRoleSchema,
  updateStaffRoleRequestSchema,
  updateStaffStatusRequestSchema,
  USERNAME_REGEX,
  uuidSchema,
  validatePasswordStrength,
  verifyOtpRequestSchema,
  type DeleteStaffResponse,
  type StaffAuditLogDto,
  type StaffUserDto,
} from '@starsglu/contracts';
import { withTransaction } from '../../infra/db.js';
import { AppError } from '../../infra/errors.js';
import type { Mailer } from '../../infra/mailer.js';
import {
  mapStaffUserRow,
  revokeAllUserSessions,
  type StaffUserRow,
} from './auth.guard.js';
import { recordStaffAuditLog } from './staffAudit.js';

const STAFF_OTP_TTL_SECONDS = 600;
const STAFF_OTP_RESEND_COOLDOWN_SECONDS = 60;
const STAFF_OTP_MAX_ATTEMPTS = 5;

const createStaffProfileFieldsSchema = z.object({
  email: z.string().trim().email(),
  phone_number: z.string().trim().regex(PHONE_ID_REGEX),
  username: z.string().trim().regex(USERNAME_REGEX),
  full_name: z.string().trim().min(1).max(100).optional(),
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

function getOtpPepper(): string {
  return process.env.OTP_PEPPER ?? 'change-me-local-dev-otp-pepper-32chars';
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
  actor_role: string;
  action: string;
  summary: string;
  created_at: Date | string;
}

const STAFF_PUBLIC_COLUMNS = `id, username, email, phone_number, full_name, role, status, email_verified_at, created_at, totp_enabled, totp_enrolled_at`;

export async function listStaffAuditLogs(pool: Pool): Promise<StaffAuditLogDto[]> {
  const result = await pool.query<StaffAuditRow>(
    `SELECT id, staff_id, target_username, actor_user_id, actor_username, actor_role, action, summary, created_at
     FROM staff_audit_logs
     ORDER BY created_at DESC
     LIMIT 200`,
  );
  return result.rows.map((row) => ({
    id: row.id,
    staff_id: row.staff_id,
    target_username: row.target_username,
    actor_user_id: row.actor_user_id,
    actor_username: row.actor_username,
    actor_role: row.actor_role,
    action: row.action,
    summary: row.summary,
    created_at:
      row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString(),
  }));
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
      'Password must be >= 8 chars with uppercase, lowercase, digit, and symbol.',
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
        [username, email.toLowerCase(), phone_number, full_name ?? username, role, passwordHash],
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
      'Password must be >= 8 chars with uppercase, lowercase, digit, and symbol.',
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

  await recordStaffAuditLog(pool, {
    staffId,
    targetUsername: existing.username,
    actor,
    action: 'STAFF_ROLE_CHANGED',
    summary: `Changed ${existing.username} role from ${existing.role} to ${parsed.data.role}.`,
  });

  return mapStaffUserRow(updated.rows[0]!);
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

    // Preserve historical username snapshots before ON DELETE SET NULL clears actor_user_id/cashier_user_id
    await client.query(
      `UPDATE order_audit_logs
       SET actor_username_snapshot = COALESCE(actor_username_snapshot, $2)
       WHERE actor_user_id = $1`,
      [staffId, target.username],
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
       SET actor_username_snapshot = COALESCE(actor_username_snapshot, $2)
       WHERE actor_user_id = $1`,
      [staffId, target.username],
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
