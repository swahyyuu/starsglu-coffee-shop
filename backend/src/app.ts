import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { HealthResponse, ReadyResponse } from '@starsglu/contracts';
import { buildCorsOptions, isProductionEnv, parseTrustProxy } from './infra/config.js';
import { createPgPool } from './infra/db.js';
import { AppError, registerErrorHandler } from './infra/errors.js';
import { createSmtpMailer, type Mailer } from './infra/mailer.js';
import {
  httpRequestDurationHistogram,
  metricsRegistry,
  normalizeMetricRoute,
} from './infra/metrics.js';
import { createMinioStorage, type ObjectStorage } from './infra/minio.js';
import { createReadinessProbes, type ReadinessProbes } from './infra/readiness.js';
import { createRedisClients } from './infra/redis.js';
import { registerInfraDecorator } from './modules/auth/auth.guard.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { staffRoutes } from './modules/auth/staff.routes.js';
import { catalogRoutes } from './modules/catalog/catalog.routes.js';
import { couponsRoutes } from './modules/coupons/coupons.routes.js';
import { adminOrdersRoutes } from './modules/orders/adminOrders.routes.js';
import { cashierOrdersRoutes } from './modules/orders/cashierOrders.routes.js';
import { customerOrdersRoutes } from './modules/orders/customerOrders.routes.js';
import { salesRoutes } from './modules/sales/sales.routes.js';
import { settingsRoutes } from './modules/settings/settings.routes.js';
import { tablesRoutes } from './modules/tables/tables.routes.js';

export interface BuildAppOptions {
  probes?: Omit<ReadinessProbes, 'close'>;
  pool?: Pool;
  redis?: Redis;
  redisSubscriber?: Redis;
  mailer?: Mailer;
  storage?: ObjectStorage;
  logger?: boolean;
}

export function buildApp(opts: BuildAppOptions = {}): FastifyInstance {
  const app = Fastify({
    logger: opts.logger ?? true,
    trustProxy: parseTrustProxy(),
  });

  const ownedPool = opts.pool ? null : createPgPool();
  const ownedRedisClients = opts.redis ? null : createRedisClients();
  const ownedProbes = opts.probes ? null : createReadinessProbes();

  const pool = opts.pool ?? ownedPool!;
  const redis = opts.redis ?? ownedRedisClients!.client;
  const ownedDuplicatedSubscriber =
    !opts.redisSubscriber && opts.redis
      ? opts.redis.duplicate({ maxRetriesPerRequest: null })
      : null;
  if (ownedDuplicatedSubscriber) {
    ownedDuplicatedSubscriber.on('error', () => {});
  }
  const redisSubscriber =
    opts.redisSubscriber ?? ownedRedisClients?.subscriber ?? ownedDuplicatedSubscriber!;
  const mailer = opts.mailer ?? createSmtpMailer();
  const storage = opts.storage ?? createMinioStorage();
  const probes = opts.probes ?? ownedProbes!;

  app.register(cookie);
  app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    frameguard: { action: 'deny' },
    noSniff: true,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    hsts: isProductionEnv()
      ? { maxAge: 31_536_000, includeSubDomains: true }
      : false,
  });
  app.register(cors, buildCorsOptions());
  app.register(rateLimit, {
    global: false,
    redis,
    nameSpace: 'ratelimit:route:',
    skipOnError: true,
    errorResponseBuilder: (_request, context) =>
      new AppError(
        429,
        'RATE_LIMITED',
        `Too many requests. Please retry in ${context.after}.`,
      ),
  });
  app.register(multipart, {
    limits: {
      fileSize: 2 * 1024 * 1024,
      files: 1,
    },
  });

  registerErrorHandler(app);
  registerInfraDecorator(app, { pool, redis, redisSubscriber, mailer, storage });

  const requestStartTimes = new WeakMap<object, bigint>();
  app.addHook('onRequest', async (request) => {
    requestStartTimes.set(request, process.hrtime.bigint());
  });

  app.addHook('onResponse', async (request, reply) => {
    const startTime = requestStartTimes.get(request);
    requestStartTimes.delete(request);
    const durationSeconds =
      startTime !== undefined
        ? Number(process.hrtime.bigint() - startTime) / 1e9
        : Math.max(0, reply.elapsedTime / 1000);
    httpRequestDurationHistogram.observe(
      {
        method: request.method.toUpperCase(),
        route: normalizeMetricRoute(request.routeOptions?.url),
        status_code: String(reply.statusCode),
      },
      durationSeconds,
    );
  });

  app.addHook('onClose', async () => {
    await Promise.allSettled([
      ownedProbes ? ownedProbes.close() : Promise.resolve(),
      ownedDuplicatedSubscriber
        ? ownedDuplicatedSubscriber.status === 'wait'
          ? Promise.resolve()
          : ownedDuplicatedSubscriber.quit().finally(() => ownedDuplicatedSubscriber.disconnect())
        : Promise.resolve(),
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

  app.get('/metrics', { config: { rateLimit: false } }, async (_request, reply) => {
    const payload = await metricsRegistry.metrics();
    return reply.type(metricsRegistry.contentType).code(200).send(payload);
  });

  app.register(authRoutes);
  app.register(staffRoutes);
  app.register(catalogRoutes);
  app.register(couponsRoutes);
  app.register(customerOrdersRoutes);
  app.register(cashierOrdersRoutes);
  app.register(adminOrdersRoutes);
  app.register(salesRoutes);
  app.register(settingsRoutes);
  app.register(tablesRoutes);

  return app;
}
