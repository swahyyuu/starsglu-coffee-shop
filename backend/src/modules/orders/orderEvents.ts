import type { Redis } from 'ioredis';
import type { SseOrderEvent } from '@starsglu/contracts';

export const ORDERS_EVENTS_CHANNEL = 'orders:events';

export async function publishOrderEvent(redis: Redis, event: SseOrderEvent): Promise<void> {
  await redis.publish(ORDERS_EVENTS_CHANNEL, JSON.stringify(event));
}
