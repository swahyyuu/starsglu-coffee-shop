import { Redis } from 'ioredis';
import { resolveEnvValue } from './config.js';

export interface RedisClients {
  client: Redis;
  subscriber: Redis;
  close(): Promise<void>;
}

export function createRedisClients(url?: string): RedisClients {
  const redisUrl =
    url ?? resolveEnvValue('REDIS_URL', 'redis://:starsglu_redis_dev_password@localhost:6379');

  const client = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 3,
    connectTimeout: 5000,
  });

  const subscriber = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
    connectTimeout: 5000,
  });

  // Prevent unhandled EventEmitter crashes during startup/shutdown or offline probes.
  client.on('error', () => {});
  subscriber.on('error', () => {});

  return {
    client,
    subscriber,
    async close(): Promise<void> {
      await Promise.allSettled([
        client.status === 'wait' ? Promise.resolve() : client.quit(),
        subscriber.status === 'wait' ? Promise.resolve() : subscriber.quit(),
      ]);
      client.disconnect();
      subscriber.disconnect();
    },
  };
}
