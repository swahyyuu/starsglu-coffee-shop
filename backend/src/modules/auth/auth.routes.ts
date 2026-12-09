import type { FastifyInstance } from 'fastify';
import {
  loginRequestSchema,
  totpLoginVerifyRequestSchema,
  totpSetupVerifyRequestSchema,
} from '@starsglu/contracts';
import { AppError } from '../../infra/errors.js';
import {
  requireStaffRole,
  STAFF_SESSION_COOKIE,
  STAFF_SESSION_TTL_SECONDS,
} from './auth.guard.js';
import {
  loginStaff,
  logoutStaff,
  verifyTotpLogin,
  verifyTotpSetup,
} from './auth.service.js';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/auth/login', async (request, reply) => {
    const parsed = loginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Username and password are required.');
    }

    const { pool, redis } = app.starsgluInfra;
    const challenge = await loginStaff(pool, redis, {
      username: parsed.data.username,
      password: parsed.data.password,
      ip: request.ip,
    });

    return reply.code(200).send(challenge);
  });

  app.post('/api/v1/auth/totp/setup-verify', async (request, reply) => {
    const parsed = totpSetupVerifyRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'INVALID_TOTP_FORMAT',
        'Valid challenge_token and 6-digit authenticator code are required.',
      );
    }

    const { pool, redis } = app.starsgluInfra;
    const { sessionId, response } = await verifyTotpSetup(pool, redis, {
      challengeToken: parsed.data.challenge_token,
      totpCode: parsed.data.totp_code,
    });

    reply.setCookie(STAFF_SESSION_COOKIE, sessionId, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production',
      maxAge: STAFF_SESSION_TTL_SECONDS,
    });

    return reply.code(200).send(response);
  });

  app.post('/api/v1/auth/totp/verify', async (request, reply) => {
    const parsed = totpLoginVerifyRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Valid challenge_token and 2FA verification code are required.',
      );
    }

    const { pool, redis } = app.starsgluInfra;
    const { sessionId, user } = await verifyTotpLogin(pool, redis, {
      challengeToken: parsed.data.challenge_token,
      code: parsed.data.code,
      useBackupCode: parsed.data.use_backup_code,
    });

    reply.setCookie(STAFF_SESSION_COOKIE, sessionId, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production',
      maxAge: STAFF_SESSION_TTL_SECONDS,
    });

    return reply.code(200).send(user);
  });

  app.post(
    '/api/v1/auth/logout',
    { preHandler: requireStaffRole(['DEVELOPER', 'ADMIN', 'CASHIER']) },
    async (request, reply) => {
      const { redis } = app.starsgluInfra;
      await logoutStaff(redis, request.staffSessionId, request.staffUser?.id);
      reply.clearCookie(STAFF_SESSION_COOKIE, { path: '/' });
      return reply.code(200).send({ ok: true });
    },
  );

  app.get(
    '/api/v1/auth/me',
    { preHandler: requireStaffRole(['DEVELOPER', 'ADMIN', 'CASHIER']) },
    async (request, reply) => {
      return reply.code(200).send(request.staffUser);
    },
  );
}
