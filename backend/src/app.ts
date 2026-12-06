import Fastify, { type FastifyInstance } from 'fastify';
import { createReadinessProbes, type ReadinessProbes } from './infra/readiness.js';

export interface BuildAppOptions {
  probes?: Omit<ReadinessProbes, 'close'>;
  logger?: boolean;
}

export function buildApp(opts: BuildAppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? true });
  const probes = opts.probes ?? createReadinessProbes();

  app.get('/healthz', async () => ({
    status: 'ok' as const,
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

    return reply.code(ready ? 200 : 503).send({
      status: ready ? ('ready' as const) : ('not_ready' as const),
      checks: { postgres, redis, minio },
    });
  });

  return app;
}
