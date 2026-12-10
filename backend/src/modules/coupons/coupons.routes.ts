import type { FastifyInstance } from 'fastify';
import { requireStaffRole } from '../auth/auth.guard.js';
import {
  createCoupon,
  deleteCoupon,
  listActiveCoupons,
  listAllCoupons,
  patchCoupon,
  updateCoupon,
} from './coupons.service.js';

export async function couponsRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = requireStaffRole(['ADMIN', 'DEVELOPER']);

  app.get('/api/v1/coupons/active', async (_request, reply) => {
    const { pool } = app.starsgluInfra;
    const coupons = await listActiveCoupons(pool);
    return reply.code(200).send(coupons);
  });

  app.get('/api/v1/admin/coupons', { preHandler: adminOnly }, async (_request, reply) => {
    const { pool } = app.starsgluInfra;
    const coupons = await listAllCoupons(pool);
    return reply.code(200).send(coupons);
  });

  app.post('/api/v1/admin/coupons', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const created = await createCoupon(pool, request.body);
    return reply.code(201).send(created);
  });

  app.put<{ Params: { id: string } }>(
    '/api/v1/admin/coupons/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const updated = await updateCoupon(pool, request.params.id, request.body);
      return reply.code(200).send(updated);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/admin/coupons/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const updated = await patchCoupon(pool, request.params.id, request.body);
      return reply.code(200).send(updated);
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/admin/coupons/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const actor = request.staffUser!;
      const result = await deleteCoupon(pool, request.params.id, actor);
      request.log.info(
        { event: 'COUPON_DELETED', couponId: result.id, couponCode: result.code, actorId: actor.id },
        'Coupon deleted by admin',
      );
      return reply.code(200).send(result);
    },
  );
}
