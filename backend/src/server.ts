import crypto from 'node:crypto';
import { buildApp } from './app.js';
import { validateRuntimeConfig } from './infra/config.js';
import { createReadinessProbes } from './infra/readiness.js';
import { startUnpaidAutoCancelWorker } from './workers/unpaidAutoCancel.js';

validateRuntimeConfig();

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';

const probes = createReadinessProbes();
const app = buildApp({ probes });
let autoCancelWorker: { stop(): void } | null = null;

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  app.log.info({ signal }, 'Draining connections before exit');

  const timer = setTimeout(() => {
    app.log.error('Graceful shutdown timed out after 15s');
    process.exit(1);
  }, 15_000);
  timer.unref();

  try {
    autoCancelWorker?.stop();
    await app.close();
    await probes.close();
    process.exit(0);
  } catch (err) {
    app.log.error({ err }, 'Error during graceful shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port, host });

const podId = process.env.HOSTNAME ?? `api-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
autoCancelWorker = startUnpaidAutoCancelWorker(
  app.starsgluInfra.pool,
  app.starsgluInfra.redis,
  podId,
);
