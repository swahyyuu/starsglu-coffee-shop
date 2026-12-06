import Fastify, { type FastifyInstance } from 'fastify';
import type { HealthResponse, ReadyResponse } from '@starsglu/contracts';
import { createReadinessProbes, type ReadinessProbes } from './infra/readiness.js';

export interface BuildAppOptions {
  probes?: Omit<ReadinessProbes, 'close'>;
  logger?: boolean;
}

export function buildApp(opts: BuildAppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? true });
  const probes = opts.probes ?? createReadinessProbes();

  app.get('/healthz', async (): Promise<HealthResponse> => ({
    status: 'ok',
    service: 'starsglu-backend',
    timestamp: new Date().toISOString(),
  }));

  app.get('/readyz', async (_request, reply) => {
    const [postgres, redis, minio] = await Promise.all([
      probes.checkPostgres(),
      probes.checkRedis(),
      probes.checkMinio(),
    ]);
    const ready = postgres && redis && minio;
    const payload: ReadyResponse = {
      status: ready ? 'ready' : 'not_ready',
      checks: { postgres, redis, minio },
    };

    return reply.code(ready ? 200 : 503).send(payload);
  });

  return app;
}
