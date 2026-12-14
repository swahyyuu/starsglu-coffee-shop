import type { FastifyInstance } from 'fastify';
import { requireStaffRole } from './auth.guard.js';
import {
  confirmStaffTotpSetup,
  createStaffUser,
  deleteStaffUser,
  initiateStaffTotpSetup,
  listStaffAuditLogs,
  listStaffUsers,
  resendStaffOtp,
  resetStaffPassword,
  resetStaffTotp,
  updateStaffRole,
  updateStaffStatus,
  updateStaffUser,
  verifyStaffOtp,
} from './staff.service.js';

export async function staffRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = requireStaffRole(['ADMIN', 'DEVELOPER']);
  const developerOnly = requireStaffRole(['DEVELOPER']);

  app.get('/api/v1/admin/staff', { preHandler: adminOnly }, async (_request, reply) => {
    const { pool } = app.starsgluInfra;
    const users = await listStaffUsers(pool);
    return reply.code(200).send(users);
  });

  app.get('/api/v1/admin/staff/audit', { preHandler: developerOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const logs = await listStaffAuditLogs(pool, request.query);
    return reply.code(200).send(logs);
  });

  app.post('/api/v1/admin/staff', { preHandler: adminOnly }, async (request, reply) => {
    const { pool, redis, mailer } = app.starsgluInfra;
    const created = await createStaffUser(pool, redis, mailer, request.staffUser!, request.body);
    return reply.code(201).send(created);
  });

  app.patch<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const updated = await updateStaffUser(
        pool,
        redis,
        request.staffUser!,
        request.params.id,
        request.body,
      );
      return reply.code(200).send(updated);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id/totp/setup',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const setup = await initiateStaffTotpSetup(
        pool,
        redis,
        request.staffUser!,
        request.params.id,
      );
      return reply.code(200).send(setup);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id/totp/confirm',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const result = await confirmStaffTotpSetup(
        pool,
        redis,
        request.staffUser!,
        request.params.id,
        request.body,
      );
      return reply.code(200).send(result);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id/verify-otp',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const verified = await verifyStaffOtp(
        pool,
        redis,
        request.staffUser!,
        request.params.id,
        request.body,
      );
      return reply.code(200).send(verified);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id/resend-otp',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis, mailer } = app.starsgluInfra;
      const result = await resendStaffOtp(
        pool,
        redis,
        mailer,
        request.staffUser!,
        request.params.id,
      );
      return reply.code(200).send(result);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id/reset-password',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const result = await resetStaffPassword(
        pool,
        redis,
        request.staffUser!,
        request.params.id,
        request.body,
      );
      return reply.code(200).send(result);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id/reset-2fa',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const updated = await resetStaffTotp(pool, redis, request.staffUser!, request.params.id);
      return reply.code(200).send(updated);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id/role',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const updated = await updateStaffRole(
        pool,
        redis,
        request.staffUser!,
        request.params.id,
        request.body,
      );
      return reply.code(200).send(updated);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id/status',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const updated = await updateStaffStatus(
        pool,
        redis,
        request.staffUser!,
        request.params.id,
        request.body,
      );
      return reply.code(200).send(updated);
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const deleted = await deleteStaffUser(
        pool,
        redis,
        request.staffUser!,
        request.params.id,
      );
      return reply.code(200).send(deleted);
    },
  );
}
