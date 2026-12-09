import crypto from 'node:crypto';
import argon2 from 'argon2';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { StaffUserDto } from '@starsglu/contracts';
import { AppError } from '../../infra/errors.js';
import {
  getStaffIdleTimeoutSeconds,
  mapStaffUserRow,
  STAFF_SESSION_TTL_SECONDS,
  type StaffUserRow,
} from './auth.guard.js';

interface StaffAuthRow extends StaffUserRow {
  password_hash: string;
}

const LOGIN_MAX_FAILED_ATTEMPTS = 15;
const LOGIN_RATE_WINDOW_SECONDS = 600;

export async function loginStaff(
  pool: Pool,
  redis: Redis,
  params: { username: string; password: string; ip: string },
): Promise<{ sessionId: string; user: StaffUserDto }> {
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
            email_verified_at, created_at, password_hash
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

  await redis.del(rateKey);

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
