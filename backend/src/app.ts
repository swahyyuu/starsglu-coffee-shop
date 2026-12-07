import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { HealthResponse, ReadyResponse } from '@starsglu/contracts';
import { createPgPool } from './infra/db.js';
import { registerErrorHandler } from './infra/errors.js';
import { createSmtpMailer, type Mailer } from './infra/mailer.js';
import { createMinioStorage, type ObjectStorage } from './infra/minio.js';
import { createReadinessProbes, type ReadinessProbes } from './infra/readiness.js';
import { createRedisClients } from './infra/redis.js';
import { registerInfraDecorator } from './modules/auth/auth.guard.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { staffRoutes } from './modules/auth/staff.routes.js';
import { catalogRoutes } from './modules/catalog/catalog.routes.js';
import { couponsRoutes } from './modules/coupons/coupons.routes.js';
import { customerOrdersRoutes } from './modules/orders/customerOrders.routes.js';
import { tablesRoutes } from './modules/tables/tables.routes.js';

export interface BuildAppOptions {
  probes?: Omit<ReadinessProbes, 'close'>;
  pool?: Pool;
  redis?: Redis;
  mailer?: Mailer;
  storage?: ObjectStorage;
  logger?: boolean;
}

export function buildApp(opts: BuildAppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? true });

  const ownedPool = opts.pool ? null : createPgPool();
  const ownedRedisClients = opts.redis ? null : createRedisClients();
  const ownedProbes = opts.probes ? null : createReadinessProbes();

  const pool = opts.pool ?? ownedPool!;
  const redis = opts.redis ?? ownedRedisClients!.client;
  const mailer = opts.mailer ?? createSmtpMailer();
  const storage = opts.storage ?? createMinioStorage();
  const probes = opts.probes ?? ownedProbes!;

  app.register(cookie);
  app.register(cors, {
    origin: true,
    credentials: true,
  });
  app.register(multipart, {
    limits: {
      fileSize: 2 * 1024 * 1024,
      files: 1,
    },
  });

  registerErrorHandler(app);
  registerInfraDecorator(app, { pool, redis, mailer, storage });

  app.addHook('onClose', async () => {
    await Promise.allSettled([
      ownedProbes ? ownedProbes.close() : Promise.resolve(),
      ownedRedisClients ? ownedRedisClients.close() : Promise.resolve(),
      ownedPool ? ownedPool.end() : Promise.resolve(),
    ]);
  });

  app.get('/healthz', async (): Promise<HealthResponse> => ({
    status: 'ok',
    service: 'starsglu-backend',
    timestamp: new Date().toISOString(),
  }));

  app.get('/readyz', async (_request, reply) => {
    const [postgres, redisOk, minio] = await Promise.all([
      probes.checkPostgres(),
      probes.checkRedis(),
      probes.checkMinio(),
    ]);
    const ready = postgres && redisOk && minio;
    const payload: ReadyResponse = {
      status: ready ? 'ready' : 'not_ready',
      checks: { postgres, redis: redisOk, minio },
    };

    return reply.code(ready ? 200 : 503).send(payload);
  });

  app.register(authRoutes);
  app.register(staffRoutes);
  app.register(catalogRoutes);
  app.register(couponsRoutes);
  app.register(customerOrdersRoutes);
  app.register(tablesRoutes);

  return app;
}
