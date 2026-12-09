import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { StaffRole, StaffStatus, StaffUserDto } from '@starsglu/contracts';
import { AppError } from '../../infra/errors.js';
import type { Mailer } from '../../infra/mailer.js';
import type { ObjectStorage } from '../../infra/minio.js';

export const STAFF_SESSION_COOKIE = 'starsglu_staff_sid';
export const STAFF_SESSION_TTL_SECONDS = 43_200; // 12 hours max sliding session TTL
export const DEFAULT_ADMIN_IDLE_TIMEOUT_SECONDS = 900; // 15 minutes for ADMIN & DEVELOPER
export const DEFAULT_CASHIER_IDLE_TIMEOUT_SECONDS = 3_600; // 60 minutes (1 hour) for CASHIER
export const DEFAULT_STAFF_IDLE_TIMEOUT_SECONDS = DEFAULT_ADMIN_IDLE_TIMEOUT_SECONDS;

export function getStaffIdleTimeoutSeconds(role?: StaffRole): number {
  const roleEnv =
    role === 'CASHIER'
      ? process.env.CASHIER_IDLE_TIMEOUT_SECONDS
      : process.env.ADMIN_IDLE_TIMEOUT_SECONDS;
  const raw = roleEnv ?? process.env.STAFF_IDLE_TIMEOUT_SECONDS;
  const fallback =
    role === 'CASHIER'
      ? DEFAULT_CASHIER_IDLE_TIMEOUT_SECONDS
      : DEFAULT_ADMIN_IDLE_TIMEOUT_SECONDS;
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export interface RequireStaffRoleOptions {
  refreshIdle?: boolean;
}

export interface StarsGluInfra {
  pool: Pool;
  redis: Redis;
  redisSubscriber: Redis;
  mailer: Mailer;
  storage: ObjectStorage;
}

export interface StaffUserRow {
  id: string;
  username: string;
  email: string;
  phone_number: string;
  full_name: string;
  role: StaffRole;
  status: StaffStatus;
  email_verified_at: Date | string | null;
  created_at: Date | string;
  totp_enabled: boolean;
  totp_enrolled_at: Date | string | null;
}

export function mapStaffUserRow(row: StaffUserRow): StaffUserDto {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    phone_number: row.phone_number,
    full_name: row.full_name,
    role: row.role,
    status: row.status,
    email_verified_at:
      row.email_verified_at === null
        ? null
        : row.email_verified_at instanceof Date
          ? row.email_verified_at.toISOString()
          : row.email_verified_at,
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    totp_enabled: Boolean(row.totp_enabled),
    totp_enrolled_at:
      row.totp_enrolled_at === null || row.totp_enrolled_at === undefined
        ? null
        : row.totp_enrolled_at instanceof Date
          ? row.totp_enrolled_at.toISOString()
          : row.totp_enrolled_at,
  };
}

declare module 'fastify' {
  interface FastifyInstance {
    starsgluInfra: StarsGluInfra;
  }
  interface FastifyRequest {
    staffUser?: StaffUserDto;
    staffSessionId?: string;
  }
}

export function registerInfraDecorator(app: FastifyInstance, infra: StarsGluInfra): void {
  if (!app.hasDecorator('starsgluInfra')) {
    app.decorate('starsgluInfra', infra);
  }
}

export async function revokeAllUserSessions(redis: Redis, userId: string): Promise<void> {
  const userSessionsKey = `staff:user-sessions:${userId}`;
  const sessionIds = await redis.smembers(userSessionsKey);
  if (sessionIds.length > 0) {
    await redis.del(
      ...sessionIds.flatMap((sid) => [`staff:session:${sid}`, `staff:session:idle:${sid}`]),
    );
  }
  await redis.del(userSessionsKey);
}

/**
 * Fastify preHandler enforcing Redis-backed staff session authentication,
 * sliding idle timeout (`SESSION_IDLE_TIMEOUT`), and 3-tier RBAC (`DEVELOPER`, `ADMIN`, `CASHIER`).
 * Attaches `request.staffUser` (`401 UNAUTHENTICATED | SESSION_IDLE_TIMEOUT`, `403 FORBIDDEN`).
 */
export function requireStaffRole(
  roles: readonly StaffRole[],
  options: RequireStaffRoleOptions = {},
): preHandlerHookHandler {
  const refreshIdle = options.refreshIdle ?? true;

  return async (request, reply) => {
    const sessionId = request.cookies?.[STAFF_SESSION_COOKIE];
    if (!sessionId || typeof sessionId !== 'string') {
      throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.');
    }

    const { pool, redis } = request.server.starsgluInfra;
    const sessionKey = `staff:session:${sessionId}`;
    const idleKey = `staff:session:idle:${sessionId}`;
    const rawSession = await redis.get(sessionKey);
    if (!rawSession) {
      await redis.del(idleKey);
      throw new AppError(401, 'UNAUTHENTICATED', 'Session expired or invalid.');
    }

    let userId: string | undefined;
    try {
      const parsed = JSON.parse(rawSession) as { userId?: string };
      userId = parsed.userId;
    } catch {
      userId = undefined;
    }

    if (!userId) {
      await redis.del(sessionKey, idleKey);
      throw new AppError(401, 'UNAUTHENTICATED', 'Session invalid.');
    }

    const idleAlive = await redis.exists(idleKey);
    if (idleAlive !== 1) {
      await redis.del(sessionKey, idleKey);
      await redis.srem(`staff:user-sessions:${userId}`, sessionId);
      reply.clearCookie(STAFF_SESSION_COOKIE, { path: '/' });
      throw new AppError(
        401,
        'SESSION_IDLE_TIMEOUT',
        'Your session expired due to inactivity. Please sign in again.',
      );
    }

    const result = await pool.query<StaffUserRow>(
      `SELECT id, username, email, phone_number, full_name, role, status,
              email_verified_at, created_at, totp_enabled, totp_enrolled_at
       FROM staff_users
       WHERE id = $1`,
      [userId],
    );

    const row = result.rows[0];
    if (!row || row.status !== 'ACTIVE') {
      await redis.del(sessionKey, idleKey);
      await redis.srem(`staff:user-sessions:${userId}`, sessionId);
      reply.clearCookie(STAFF_SESSION_COOKIE, { path: '/' });
      throw new AppError(401, 'UNAUTHENTICATED', 'Staff account is not active.');
    }

    // Refresh 12-hour session TTL and role-aware sliding idle TTL on authenticated non-SSE requests
    const idleTimeoutSeconds = getStaffIdleTimeoutSeconds(row.role);
    const ttlOps: Array<Promise<unknown>> = [
      redis.expire(sessionKey, STAFF_SESSION_TTL_SECONDS),
      redis.expire(`staff:user-sessions:${userId}`, STAFF_SESSION_TTL_SECONDS),
    ];
    if (refreshIdle) {
      ttlOps.push(redis.expire(idleKey, idleTimeoutSeconds));
    }
    await Promise.all(ttlOps);

    if (!roles.includes(row.role)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'You do not have permission to access this resource.',
      );
    }

    request.staffUser = {
      ...mapStaffUserRow(row),
      idle_timeout_seconds: idleTimeoutSeconds,
    };
    request.staffSessionId = sessionId;
  };
}
