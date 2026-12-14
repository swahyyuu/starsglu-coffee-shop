import type { FastifyInstance } from 'fastify';
import {
  createCustomerOrder,
  lookupOrderByCode,
  validateCartStock,
} from './orders.service.js';

const GUEST_SESSION_COOKIE = 'guest_session_id';

export async function customerOrdersRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/api/v1/cart/validate-stock',
    { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } },
    async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const result = await validateCartStock(pool, request.body);
    return reply.code(200).send(result);
  });

  app.post(
    '/api/v1/orders',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
    const { pool, redis } = app.starsgluInfra;
    const idempotencyHeader = request.headers['idempotency-key'];
    const idempotencyKey = typeof idempotencyHeader === 'string' ? idempotencyHeader : null;
    const guestSessionCookie = request.cookies?.[GUEST_SESSION_COOKIE];
    const guestSessionId = typeof guestSessionCookie === 'string' ? guestSessionCookie : null;

    const { order, isIdempotentReplay } = await createCustomerOrder(pool, redis, request.body, {
      idempotencyKey,
      guestSessionId,
      clientIp: request.ip,
    });

    return reply.code(isIdempotentReplay ? 200 : 201).send(order);
  });

  app.get<{ Params: { receiptCode: string } }>(
    '/api/v1/orders/lookup/:receiptCode',
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const order = await lookupOrderByCode(
        pool,
        redis,
        request.params.receiptCode,
        request.ip,
        request.log,
      );
      return reply.code(200).send(order);
    },
  );
}
