import type { FastifyInstance } from 'fastify';
import { isAllowedOrigin } from '../../infra/config.js';
import { requireStaffRole } from '../auth/auth.guard.js';
import {
  createWalkInOrder,
  listCashierOrders,
  transitionCashierOrderStatus,
  updateUnpaidOrderItems,
  verifyOrderPayment,
} from './cashierOrders.service.js';
import { ORDERS_EVENTS_CHANNEL } from './orderEvents.js';

const SSE_HEARTBEAT_INTERVAL_MS = 20_000;

export async function cashierOrdersRoutes(app: FastifyInstance): Promise<void> {
  const cashierOnly = requireStaffRole(['CASHIER', 'DEVELOPER']);
  const cashierStreamGuard = requireStaffRole(['CASHIER', 'DEVELOPER'], { refreshIdle: false });

  const activeClients = new Set<{
    send(payload: string): void;
    close(): void;
  }>();

  let subscribePromise: Promise<void> | null = null;
  let messageListenerAttached = false;

  const ensureRedisSubscribed = async (): Promise<void> => {
    const { redisSubscriber } = app.starsgluInfra;
    if (!messageListenerAttached) {
      messageListenerAttached = true;
      redisSubscriber.on('message', (channel, message) => {
        if (channel !== ORDERS_EVENTS_CHANNEL) return;
        for (const client of activeClients) {
          client.send(message);
        }
      });
    }
    if (!subscribePromise) {
      subscribePromise = redisSubscriber
        .subscribe(ORDERS_EVENTS_CHANNEL)
        .then(() => undefined)
        .catch((err) => {
          subscribePromise = null;
          throw err;
        });
    }
    await subscribePromise;
  };

  app.addHook('onClose', async () => {
    for (const client of Array.from(activeClients)) {
      client.close();
    }
    activeClients.clear();
  });

  app.get(
    '/api/v1/cashier/orders',
    { preHandler: cashierOnly },
    async (_request, reply) => {
      const { pool } = app.starsgluInfra;
      const orders = await listCashierOrders(pool);
      return reply.code(200).send(orders);
    },
  );

  app.get(
    '/api/v1/cashier/orders/stream',
    { preHandler: cashierStreamGuard },
    async (request, reply) => {
      await ensureRedisSubscribed();

      reply.hijack();

      const origin = request.headers.origin;
      const headers: Record<string, string> = {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      };
      if (origin && isAllowedOrigin(origin)) {
        headers['Access-Control-Allow-Origin'] = origin;
        headers['Access-Control-Allow-Credentials'] = 'true';
        headers['Vary'] = 'Origin';
      }

      reply.raw.writeHead(200, headers);
      reply.raw.write('retry: 1000\n\n: connected\n\n');

      let closed = false;
      const heartbeatTimer = setInterval(() => {
        if (closed || reply.raw.destroyed || reply.raw.writableEnded) return;
        try {
          reply.raw.write(': heartbeat\n\n');
        } catch {
          clientHandle.close();
        }
      }, SSE_HEARTBEAT_INTERVAL_MS);
      heartbeatTimer.unref();

      const clientHandle = {
        send(payload: string) {
          if (closed || reply.raw.destroyed || reply.raw.writableEnded) return;
          try {
            reply.raw.write(`data: ${payload}\n\n`);
          } catch {
            clientHandle.close();
          }
        },
        close() {
          if (closed) return;
          closed = true;
          clearInterval(heartbeatTimer);
          activeClients.delete(clientHandle);
          if (!reply.raw.destroyed && !reply.raw.writableEnded) {
            reply.raw.end();
          }
        },
      };

      activeClients.add(clientHandle);
      request.raw.on('close', () => clientHandle.close());
      request.raw.on('aborted', () => clientHandle.close());
    },
  );

  app.post(
    '/api/v1/cashier/orders/walk-in',
    { preHandler: cashierOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const idempotencyHeader = request.headers['idempotency-key'];
      const idempotencyKey = typeof idempotencyHeader === 'string' ? idempotencyHeader : null;

      const { order, isIdempotentReplay } = await createWalkInOrder(
        pool,
        redis,
        request.staffUser!,
        request.body,
        idempotencyKey,
      );
      return reply.code(isIdempotentReplay ? 200 : 201).send(order);
    },
  );

  app.put<{ Params: { orderId: string } }>(
    '/api/v1/cashier/orders/:orderId/items',
    { preHandler: cashierOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const updated = await updateUnpaidOrderItems(
        pool,
        redis,
        request.staffUser!,
        request.params.orderId,
        request.body,
      );
      return reply.code(200).send(updated);
    },
  );

  app.post<{ Params: { orderId: string } }>(
    '/api/v1/cashier/orders/:orderId/verify-payment',
    { preHandler: cashierOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const result = await verifyOrderPayment(
        pool,
        redis,
        request.staffUser!,
        request.params.orderId,
        request.body,
      );
      return reply.code(200).send(result);
    },
  );

  app.patch<{ Params: { orderId: string } }>(
    '/api/v1/cashier/orders/:orderId/status',
    { preHandler: cashierOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const updated = await transitionCashierOrderStatus(
        pool,
        redis,
        request.staffUser!,
        request.params.orderId,
        request.body,
      );
      return reply.code(200).send(updated);
    },
  );
}
