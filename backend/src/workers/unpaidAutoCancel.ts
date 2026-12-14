import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { withTransaction } from '../infra/db.js';
import { ordersAutoCancelledCounter } from '../infra/metrics.js';
import { restoreCouponQuota } from '../modules/coupons/coupons.service.js';
import { publishOrderEvent } from '../modules/orders/orderEvents.js';

const AUTO_CANCEL_LOCK_KEY = 'lock:unpaid-auto-cancel';
const AUTO_CANCEL_LOCK_TTL_SECONDS = 25;

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0
`;

interface ExpiredOrderRow {
  id: string;
  slip_code: string;
  coupon_id: string | null;
  expires_at: Date | string;
}

export async function runUnpaidAutoCancelOnce(
  pool: Pool,
  redis: Redis,
  podId: string,
): Promise<number> {
  const acquired = await redis.set(
    AUTO_CANCEL_LOCK_KEY,
    podId,
    'EX',
    AUTO_CANCEL_LOCK_TTL_SECONDS,
    'NX',
  );
  if (acquired !== 'OK') {
    return 0;
  }

  let cancelledIds: string[] = [];
  try {
    cancelledIds = await withTransaction(pool, async (client) => {
      const expiredRes = await client.query<ExpiredOrderRow>(
        `SELECT id, slip_code, coupon_id, expires_at
         FROM orders
         WHERE order_status = 'WAITING_PAYMENT'
           AND expires_at <= NOW()
         FOR UPDATE SKIP LOCKED`,
      );

      if (expiredRes.rows.length === 0) {
        return [];
      }

      const ids: string[] = [];
      for (const order of expiredRes.rows) {
        await client.query(
          `UPDATE orders
           SET order_status = 'CANCELLED',
               cancel_reason = 'AUTO_CANCELLED_UNPAID_30M',
               updated_at = NOW()
           WHERE id = $1`,
          [order.id],
        );

        if (order.coupon_id) {
          await restoreCouponQuota(client, order.coupon_id);
        }

        await client.query(
          `INSERT INTO order_audit_logs (
             order_id, actor_type, actor_user_id, actor_full_name, actor_role, action,
             before_snapshot_json, after_snapshot_json, metadata_json
           ) VALUES ($1, 'SYSTEM', NULL, 'System Worker', 'SYSTEM', 'AUTO_CANCELLED_UNPAID_30M', $2::jsonb, $3::jsonb, $4::jsonb)`,
          [
            order.id,
            JSON.stringify({
              order_status: 'WAITING_PAYMENT',
              payment_status: 'UNPAID',
              expires_at:
                order.expires_at instanceof Date
                  ? order.expires_at.toISOString()
                  : order.expires_at,
            }),
            JSON.stringify({
              order_status: 'CANCELLED',
              cancel_reason: 'AUTO_CANCELLED_UNPAID_30M',
            }),
            JSON.stringify({
              worker: 'unpaidAutoCancel',
              pod_id: podId,
            }),
          ],
        );

        ids.push(order.id);
      }

      return ids;
    });
  } finally {
    await redis.eval(RELEASE_LOCK_LUA, 1, AUTO_CANCEL_LOCK_KEY, podId).catch(() => {});
  }

  if (cancelledIds.length > 0) {
    ordersAutoCancelledCounter.inc(cancelledIds.length);
  }

  const nowIso = new Date().toISOString();
  await Promise.all(
    cancelledIds.map((orderId) =>
      publishOrderEvent(redis, {
        type: 'ORDER_AUTO_CANCELLED',
        order_id: orderId,
        timestamp: nowIso,
      }),
    ),
  );

  return cancelledIds.length;
}

export function startUnpaidAutoCancelWorker(
  pool: Pool,
  redis: Redis,
  podId: string,
  intervalMs = 30_000,
): { stop(): void } {
  let inFlight = false;
  let stopped = false;

  const timer = setInterval(() => {
    if (stopped || inFlight) return;
    inFlight = true;
    void runUnpaidAutoCancelOnce(pool, redis, podId)
      .catch(() => {
        // Keep worker loop alive across transient DB/Redis blips
      })
      .finally(() => {
        inFlight = false;
      });
  }, intervalMs);

  timer.unref();

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
