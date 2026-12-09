import crypto from 'node:crypto';
import argon2 from 'argon2';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import {
  OTP_CODE_REGEX,
  TOTP_BACKUP_CODE_COUNT,
  TOTP_CHALLENGE_TTL_SECONDS,
  TOTP_LOCKOUT_SECONDS,
  TOTP_MAX_FAILED_ATTEMPTS,
  type LoginChallengeResponse,
  type StaffUserDto,
  type TotpSetupVerifyResponse,
} from '@starsglu/contracts';
import { withTransaction } from '../../infra/db.js';
import { AppError } from '../../infra/errors.js';
import {
  getStaffIdleTimeoutSeconds,
  mapStaffUserRow,
  STAFF_SESSION_TTL_SECONDS,
  type StaffUserRow,
} from './auth.guard.js';
import { recordStaffAuditLog } from './staffAudit.js';
import {
  buildOtpAuthUri,
  generateBackupRecoveryCodes,
  generateTotpQrDataUrl,
  generateTotpSecret,
  hashBackupCode,
  verifyAndConsumeBackupCodeHash,
  verifyTotpCode,
} from './totp.service.js';

interface StaffAuthRow extends StaffUserRow {
  password_hash: string;
  totp_secret: string | null;
  totp_backup_codes_hash: string[];
}

interface TotpChallengePayload {
  userId: string;
  mode: 'SETUP' | 'VERIFY';
  pendingSecret?: string;
}

const LOGIN_MAX_FAILED_ATTEMPTS = 15;
const LOGIN_RATE_WINDOW_SECONDS = 600;

function challengeRedisKey(token: string): string {
  return `auth:totp:challenge:${token}`;
}

function totpFailedRedisKey(userId: string): string {
  return `auth:totp:failed:${userId}`;
}

async function issueStaffSession(
  redis: Redis,
  row: StaffUserRow,
): Promise<{ sessionId: string; user: StaffUserDto }> {
  const sessionId = crypto.randomBytes(32).toString('hex');
  const sessionKey = `staff:session:${sessionId}`;
  const idleKey = `staff:session:idle:${sessionId}`;
  const userSessionsKey = `staff:user-sessions:${row.id}`;
  const idleTtlSeconds = getStaffIdleTimeoutSeconds(row.role);

  await Promise.all([
    redis.set(sessionKey, JSON.stringify({ userId: row.id }), 'EX', STAFF_SESSION_TTL_SECONDS),
    redis.set(idleKey, '1', 'EX', idleTtlSeconds),
    redis.sadd(userSessionsKey, sessionId),
  ]);
  await redis.expire(userSessionsKey, STAFF_SESSION_TTL_SECONDS);

  return {
    sessionId,
    user: {
      ...mapStaffUserRow(row),
      idle_timeout_seconds: idleTtlSeconds,
    },
  };
}

async function recordTotpFailure(
  redis: Redis,
  userId: string,
  challengeToken: string,
): Promise<never> {
  const failKey = totpFailedRedisKey(userId);
  const nextFails = await redis.incr(failKey);
  if (nextFails === 1) {
    await redis.expire(failKey, TOTP_LOCKOUT_SECONDS);
  }
  if (nextFails >= TOTP_MAX_FAILED_ATTEMPTS) {
    await redis.del(challengeRedisKey(challengeToken));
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

async function readTotpChallenge(
  redis: Redis,
  challengeToken: string,
  expectedMode: 'SETUP' | 'VERIFY',
): Promise<TotpChallengePayload> {
  const raw = await redis.get(challengeRedisKey(challengeToken));
  if (!raw) {
    throw new AppError(
      401,
      'TOTP_CHALLENGE_EXPIRED',
      'Your 2FA verification challenge has expired. Please sign in again.',
    );
  }

  let parsed: TotpChallengePayload | null = null;
  try {
    parsed = JSON.parse(raw) as TotpChallengePayload;
  } catch {
    parsed = null;
  }

  if (!parsed || !parsed.userId || parsed.mode !== expectedMode) {
    throw new AppError(
      401,
      'TOTP_CHALLENGE_EXPIRED',
      'Invalid or expired 2FA verification challenge. Please sign in again.',
    );
  }

  const fails = Number((await redis.get(totpFailedRedisKey(parsed.userId))) ?? '0');
  if (fails >= TOTP_MAX_FAILED_ATTEMPTS) {
    throw new AppError(
      429,
      'TOTP_LOCKED',
      'Too many failed 2FA attempts. Please wait 5 minutes before trying again.',
    );
  }

  return parsed;
}

export async function loginStaff(
  pool: Pool,
  redis: Redis,
  params: { username: string; password: string; ip: string },
): Promise<LoginChallengeResponse> {
  const rateKey = `auth:login:failed:${params.ip}`;
  const currentFails = Number((await redis.get(rateKey)) ?? '0');
  if (currentFails >= LOGIN_MAX_FAILED_ATTEMPTS) {
    throw new AppError(
      429,
      'RATE_LIMITED',
      'Too many failed login attempts. Please wait 10 minutes before trying again.',
    );
  }

  const identifier = params.username.trim();
  const result = await pool.query<StaffAuthRow>(
    `SELECT id, username, email, phone_number, full_name, role, status,
            email_verified_at, created_at, totp_enabled, totp_enrolled_at,
            password_hash, totp_secret
     FROM staff_users
     WHERE LOWER(username) = LOWER($1) OR LOWER(email) = LOWER($1)
     LIMIT 1`,
    [identifier],
  );

  const row = result.rows[0];
  const passwordValid = row ? await argon2.verify(row.password_hash, params.password) : false;

  if (!row || !passwordValid) {
    const nextFails = await redis.incr(rateKey);
    if (nextFails === 1) {
      await redis.expire(rateKey, LOGIN_RATE_WINDOW_SECONDS);
    }
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid username or password.');
  }

  if (row.status === 'PENDING_EMAIL_VERIFICATION') {
    throw new AppError(
      403,
      'EMAIL_NOT_VERIFIED',
      'Email OTP verification is pending for this account.',
    );
  }

  if (row.status === 'DEACTIVATED') {
    throw new AppError(403, 'ACCOUNT_DEACTIVATED', 'This staff account has been deactivated.');
  }

  const totpFails = Number((await redis.get(totpFailedRedisKey(row.id))) ?? '0');
  if (totpFails >= TOTP_MAX_FAILED_ATTEMPTS) {
    throw new AppError(
      429,
      'TOTP_LOCKED',
      'Too many failed 2FA attempts. Please wait 5 minutes before trying again.',
    );
  }

  await redis.del(rateKey);

  const challengeToken = crypto.randomBytes(32).toString('hex');
  if (!row.totp_enabled || !row.totp_secret) {
    const pendingSecret = generateTotpSecret();
    const otpauthUrl = buildOtpAuthUri(row.username, pendingSecret);
    const qrCodeDataUrl = generateTotpQrDataUrl(otpauthUrl);

    const payload: TotpChallengePayload = {
      userId: row.id,
      mode: 'SETUP',
      pendingSecret,
    };
    await redis.set(
      challengeRedisKey(challengeToken),
      JSON.stringify(payload),
      'EX',
      TOTP_CHALLENGE_TTL_SECONDS,
    );

    return {
      status: 'TOTP_SETUP_REQUIRED',
      challenge_token: challengeToken,
      expires_in_seconds: TOTP_CHALLENGE_TTL_SECONDS,
      username: row.username,
      role: row.role,
      setup: {
        manual_secret: pendingSecret,
        otpauth_url: otpauthUrl,
        qr_code_data_url: qrCodeDataUrl,
      },
    };
  }

  const payload: TotpChallengePayload = {
    userId: row.id,
    mode: 'VERIFY',
  };
  await redis.set(
    challengeRedisKey(challengeToken),
    JSON.stringify(payload),
    'EX',
    TOTP_CHALLENGE_TTL_SECONDS,
  );

  return {
    status: 'TOTP_REQUIRED',
    challenge_token: challengeToken,
    expires_in_seconds: TOTP_CHALLENGE_TTL_SECONDS,
    username: row.username,
    role: row.role,
  };
}

export async function verifyTotpSetup(
  pool: Pool,
  redis: Redis,
  params: { challengeToken: string; totpCode: string },
): Promise<{ sessionId: string; response: TotpSetupVerifyResponse }> {
  const challenge = await readTotpChallenge(redis, params.challengeToken, 'SETUP');
  const pendingSecret = challenge.pendingSecret;
  if (!pendingSecret) {
    throw new AppError(
      401,
      'TOTP_CHALLENGE_EXPIRED',
      'Invalid 2FA setup session. Please sign in again.',
    );
  }

  if (!verifyTotpCode(pendingSecret, params.totpCode)) {
    await recordTotpFailure(redis, challenge.userId, params.challengeToken);
  }

  const backupCodes = generateBackupRecoveryCodes(TOTP_BACKUP_CODE_COUNT);
  const backupHashes = backupCodes.map(hashBackupCode);

  const updatedRow = await withTransaction(pool, async (client) => {
    const userRes = await client.query<StaffUserRow>(
      `SELECT id, username, email, phone_number, full_name, role, status,
              email_verified_at, created_at, totp_enabled, totp_enrolled_at
       FROM staff_users
       WHERE id = $1
       FOR UPDATE`,
      [challenge.userId],
    );
    const current = userRes.rows[0];
    if (!current || current.status !== 'ACTIVE') {
      throw new AppError(403, 'ACCOUNT_DEACTIVATED', 'This staff account is not active.');
    }
    if (current.totp_enabled) {
      throw new AppError(409, 'TOTP_ALREADY_ENABLED', '2FA is already enabled for this account.');
    }

    const consumed = await redis.del(challengeRedisKey(params.challengeToken));
    if (consumed !== 1) {
      throw new AppError(
        401,
        'TOTP_CHALLENGE_EXPIRED',
        '2FA setup challenge has already been used or expired.',
      );
    }

    const upd = await client.query<StaffUserRow>(
      `UPDATE staff_users
       SET totp_secret = $2,
           totp_enabled = TRUE,
           totp_enrolled_at = NOW(),
           totp_backup_codes_hash = $3::jsonb,
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, username, email, phone_number, full_name, role, status,
                 email_verified_at, created_at, totp_enabled, totp_enrolled_at`,
      [challenge.userId, pendingSecret, JSON.stringify(backupHashes)],
    );
    const saved = upd.rows[0]!;

    await recordStaffAuditLog(client, {
      staffId: saved.id,
      targetUsername: saved.username,
      actor: { id: saved.id, username: saved.username, role: saved.role },
      action: 'TOTP_ENROLLED',
      summary: `Enrolled Google Authenticator 2FA for @${saved.username}; generated ${TOTP_BACKUP_CODE_COUNT} backup recovery codes.`,
    });

    return saved;
  });

  await redis.del(totpFailedRedisKey(updatedRow.id));
  const { sessionId, user } = await issueStaffSession(redis, updatedRow);

  return {
    sessionId,
    response: {
      user,
      backup_codes: backupCodes,
    },
  };
}

export async function verifyTotpLogin(
  pool: Pool,
  redis: Redis,
  params: { challengeToken: string; code: string; useBackupCode: boolean },
): Promise<{ sessionId: string; user: StaffUserDto }> {
  const challenge = await readTotpChallenge(redis, params.challengeToken, 'VERIFY');

  if (!params.useBackupCode) {
    const trimmed = params.code.trim();
    if (!OTP_CODE_REGEX.test(trimmed)) {
      throw new AppError(
        400,
        'INVALID_TOTP_FORMAT',
        'Google Authenticator code must be 6 numeric digits.',
      );
    }

    const userRes = await pool.query<StaffAuthRow>(
      `SELECT id, username, email, phone_number, full_name, role, status,
              email_verified_at, created_at, totp_enabled, totp_enrolled_at,
              totp_secret
       FROM staff_users
       WHERE id = $1
       LIMIT 1`,
      [challenge.userId],
    );
    const row = userRes.rows[0];
    if (!row || row.status !== 'ACTIVE') {
      await redis.del(challengeRedisKey(params.challengeToken));
      throw new AppError(403, 'ACCOUNT_DEACTIVATED', 'This staff account is not active.');
    }
    if (!row.totp_enabled || !row.totp_secret) {
      await redis.del(challengeRedisKey(params.challengeToken));
      throw new AppError(
        401,
        'TOTP_CHALLENGE_EXPIRED',
        '2FA was reset for this account. Please sign in again to re-enroll.',
      );
    }

    if (!verifyTotpCode(row.totp_secret, trimmed)) {
      await recordTotpFailure(redis, row.id, params.challengeToken);
    }

    const consumed = await redis.del(challengeRedisKey(params.challengeToken));
    if (consumed !== 1) {
      throw new AppError(
        401,
        'TOTP_CHALLENGE_EXPIRED',
        '2FA verification challenge has already been used or expired.',
      );
    }

    await redis.del(totpFailedRedisKey(row.id));
    await recordStaffAuditLog(pool, {
      staffId: row.id,
      targetUsername: row.username,
      actor: { id: row.id, username: row.username, role: row.role },
      action: 'TOTP_VERIFIED',
      summary: `Verified Google Authenticator 2FA code during sign-in for @${row.username}.`,
    });

    return issueStaffSession(redis, row);
  }

  // Backup recovery code path (transactional single-use consumption)
  const outcome = await withTransaction(pool, async (client) => {
    const userRes = await client.query<StaffAuthRow>(
      `SELECT id, username, email, phone_number, full_name, role, status,
              email_verified_at, created_at, totp_enabled, totp_enrolled_at,
              totp_secret, totp_backup_codes_hash
       FROM staff_users
       WHERE id = $1
       FOR UPDATE`,
      [challenge.userId],
    );
    const row = userRes.rows[0];
    if (!row || row.status !== 'ACTIVE') {
      throw new AppError(403, 'ACCOUNT_DEACTIVATED', 'This staff account is not active.');
    }
    if (!row.totp_enabled || !row.totp_secret) {
      throw new AppError(
        401,
        'TOTP_CHALLENGE_EXPIRED',
        '2FA was reset for this account. Please sign in again to re-enroll.',
      );
    }

    const hashes = Array.isArray(row.totp_backup_codes_hash) ? row.totp_backup_codes_hash : [];
    const consumedBackup = verifyAndConsumeBackupCodeHash(params.code, hashes);
    if (!consumedBackup.valid) {
      return { matched: false as const, userId: row.id };
    }

    const consumedChallenge = await redis.del(challengeRedisKey(params.challengeToken));
    if (consumedChallenge !== 1) {
      throw new AppError(
        401,
        'TOTP_CHALLENGE_EXPIRED',
        '2FA verification challenge has already been used or expired.',
      );
    }

    await client.query(
      `UPDATE staff_users
       SET totp_backup_codes_hash = $2::jsonb, updated_at = NOW()
       WHERE id = $1`,
      [row.id, JSON.stringify(consumedBackup.remainingHashes)],
    );

    await recordStaffAuditLog(client, {
      staffId: row.id,
      targetUsername: row.username,
      actor: { id: row.id, username: row.username, role: row.role },
      action: 'TOTP_BACKUP_USED',
      summary: `Signed in using a single-use backup recovery code for @${row.username} (${consumedBackup.remainingHashes.length} remaining).`,
    });

    return { matched: true as const, row };
  });

  if (!outcome.matched) {
    const failKey = totpFailedRedisKey(outcome.userId);
    const nextFails = await redis.incr(failKey);
    if (nextFails === 1) {
      await redis.expire(failKey, TOTP_LOCKOUT_SECONDS);
    }
    if (nextFails >= TOTP_MAX_FAILED_ATTEMPTS) {
      await redis.del(challengeRedisKey(params.challengeToken));
      throw new AppError(
        429,
        'TOTP_LOCKED',
        'Too many failed 2FA attempts. Please wait 5 minutes before trying again.',
      );
    }
    throw new AppError(400, 'INVALID_BACKUP_CODE', 'Invalid or already-used backup recovery code.', {
      attempts_remaining: Math.max(0, TOTP_MAX_FAILED_ATTEMPTS - nextFails),
    });
  }

  await redis.del(totpFailedRedisKey(outcome.row.id));
  return issueStaffSession(redis, outcome.row);
}

export async function logoutStaff(
  redis: Redis,
  sessionId: string | undefined,
  userId: string | undefined,
): Promise<void> {
  if (sessionId) {
    await redis.del(`staff:session:${sessionId}`, `staff:session:idle:${sessionId}`);
    if (userId) {
      await redis.srem(`staff:user-sessions:${userId}`, sessionId);
    }
  }
}
