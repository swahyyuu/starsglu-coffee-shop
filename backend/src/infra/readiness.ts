import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { resolveEnvValue } from './config.js';
import { DEFAULT_DATABASE_URL } from './db.js';

export interface ReadinessProbes {
  checkPostgres(): Promise<boolean>;
  checkRedis(): Promise<boolean>;
  checkMinio(): Promise<boolean>;
  close(): Promise<void>;
}

export function createReadinessProbes(): ReadinessProbes {
  const pool = new Pool({
    connectionString: resolveEnvValue('DATABASE_URL', DEFAULT_DATABASE_URL),
    connectionTimeoutMillis: 2000,
  });

  const redis = new Redis(
    resolveEnvValue('REDIS_URL', 'redis://:starsglu_redis_dev_password@localhost:6379'),
    {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
  });
  // Prevent unhandled error events when Redis is offline during /readyz probes.
  redis.on('error', () => {});

  const minioBaseUrl = resolveEnvValue('MINIO_ENDPOINT', 'http://localhost:9000').replace(
    /\/$/,
    '',
  );

  return {
    async checkPostgres(): Promise<boolean> {
      try {
        await pool.query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },

    async checkRedis(): Promise<boolean> {
      try {
        if (redis.status === 'wait') {
          await redis.connect();
        }
        return (await redis.ping()) === 'PONG';
      } catch {
        return false;
      }
    },

    async checkMinio(): Promise<boolean> {
      try {
        const res = await fetch(`${minioBaseUrl}/minio/health/live`, {
          signal: AbortSignal.timeout(2000),
        });
        return res.ok;
      } catch {
        return false;
      }
    },

    async close(): Promise<void> {
      redis.disconnect();
      await pool.end();
    },
  };
}
