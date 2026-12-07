import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { StaffRole, StaffStatus, StaffUserDto } from '@starsglu/contracts';
import { AppError } from '../../infra/errors.js';
import type { Mailer } from '../../infra/mailer.js';
import type { ObjectStorage } from '../../infra/minio.js';

export const STAFF_SESSION_COOKIE = 'starsglu_staff_sid';
export const STAFF_SESSION_TTL_SECONDS = 43_200; // 12 hours sliding TTL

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
    await redis.del(...sessionIds.map((sid) => `staff:session:${sid}`));
  }
  await redis.del(userSessionsKey);
}

/**
 * Fastify preHandler enforcing Redis-backed staff session authentication and two-role RBAC.
 * Attaches `request.staffUser` (`401 UNAUTHENTICATED`, `403 FORBIDDEN`).
 */
export function requireStaffRole(roles: readonly StaffRole[]): preHandlerHookHandler {
  return async (request) => {
    const sessionId = request.cookies?.[STAFF_SESSION_COOKIE];
    if (!sessionId || typeof sessionId !== 'string') {
      throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.');
    }

    const { pool, redis } = request.server.starsgluInfra;
    const sessionKey = `staff:session:${sessionId}`;
    const rawSession = await redis.get(sessionKey);
    if (!rawSession) {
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
      await redis.del(sessionKey);
      throw new AppError(401, 'UNAUTHENTICATED', 'Session invalid.');
    }

    const result = await pool.query<StaffUserRow>(
      `SELECT id, username, email, phone_number, full_name, role, status, email_verified_at, created_at
       FROM staff_users
       WHERE id = $1`,
      [userId],
    );

    const row = result.rows[0];
    if (!row || row.status !== 'ACTIVE') {
      await redis.del(sessionKey);
      await redis.srem(`staff:user-sessions:${userId}`, sessionId);
      throw new AppError(401, 'UNAUTHENTICATED', 'Staff account is not active.');
    }

    // Refresh 12-hour sliding TTL
    await Promise.all([
      redis.expire(sessionKey, STAFF_SESSION_TTL_SECONDS),
      redis.expire(`staff:user-sessions:${userId}`, STAFF_SESSION_TTL_SECONDS),
    ]);

    if (!roles.includes(row.role)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'You do not have permission to access this resource.',
      );
    }

    request.staffUser = mapStaffUserRow(row);
    request.staffSessionId = sessionId;
  };
}
