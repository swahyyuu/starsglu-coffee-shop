import type { FastifyInstance } from 'fastify';
import { requireStaffRole } from './auth.guard.js';
import {
  createStaffUser,
  listStaffUsers,
  resendStaffOtp,
  resetStaffPassword,
  updateStaffStatus,
  verifyStaffOtp,
} from './staff.service.js';

export async function staffRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = requireStaffRole(['ADMIN']);

  app.get('/api/v1/admin/staff', { preHandler: adminOnly }, async (_request, reply) => {
    const { pool } = app.starsgluInfra;
    const users = await listStaffUsers(pool);
    return reply.code(200).send(users);
  });

  app.post('/api/v1/admin/staff', { preHandler: adminOnly }, async (request, reply) => {
    const { pool, redis, mailer } = app.starsgluInfra;
    const created = await createStaffUser(pool, redis, mailer, request.body);
    return reply.code(201).send(created);
  });

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id/verify-otp',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const verified = await verifyStaffOtp(pool, redis, request.params.id, request.body);
      return reply.code(200).send(verified);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id/resend-otp',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis, mailer } = app.starsgluInfra;
      const result = await resendStaffOtp(pool, redis, mailer, request.params.id);
      return reply.code(200).send(result);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/staff/:id/reset-password',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const result = await resetStaffPassword(pool, redis, request.params.id, request.body);
      return reply.code(200).send(result);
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
        request.staffUser!.id,
        request.params.id,
        request.body,
      );
      return reply.code(200).send(updated);
    },
  );
}
