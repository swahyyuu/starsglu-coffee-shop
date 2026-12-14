import assert from 'node:assert/strict';
import test from 'node:test';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { buildApp } from '../../src/app.js';
import {
  metricsRegistry,
  normalizeMetricRoute,
  orderLookupFailuresCounter,
  ordersAutoCancelledCounter,
} from '../../src/infra/metrics.js';
import { runUnpaidAutoCancelOnce } from '../../src/workers/unpaidAutoCancel.js';

async function readCounterValue(counter: { get(): Promise<{ values: Array<{ value: number }> }> }): Promise<number> {
  const metric = await counter.get();
  return metric.values[0]?.value ?? 0;
}

test('normalizeMetricRoute collapses unmatched paths to prevent high-cardinality labels', () => {
  assert.equal(normalizeMetricRoute('/api/v1/orders/lookup/:receiptCode'), '/api/v1/orders/lookup/:receiptCode');
  assert.equal(normalizeMetricRoute(undefined), 'unmatched');
  assert.equal(normalizeMetricRoute(''), 'unmatched');
});

test('runUnpaidAutoCancelOnce increments orders_auto_cancelled_total when orders expire', async () => {
  const before = await readCounterValue(ordersAutoCancelledCounter);

  const mockClient = {
    query: async (sql: string) => {
      if (sql.includes('SELECT id, slip_code, coupon_id, expires_at')) {
        return {
          rows: [
            {
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              slip_code: 'SLIP-1234',
              coupon_id: null,
              expires_at: new Date('2026-12-14T00:00:00Z'),
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    },
    release: () => {},
  };

  const mockPool = {
    connect: async () => mockClient,
  } as unknown as Pool;

  const mockRedis = {
    set: async () => 'OK',
    eval: async () => 1,
    publish: async () => 1,
  } as unknown as Redis;

  const cancelledCount = await runUnpaidAutoCancelOnce(mockPool, mockRedis, 'pod-metrics-test');
  assert.equal(cancelledCount, 1);

  const after = await readCounterValue(ordersAutoCancelledCounter);
  assert.equal(after, before + 1);
});

test('GET /metrics exposes Prometheus text format with histogram, lookup failure, and auto-cancel metrics', async () => {
  const counters = new Map<string, number>();
  const mockRedis = {
    defineCommand: () => {},
    get: async (key: string) => (counters.has(key) ? String(counters.get(key)) : null),
    incr: async (key: string) => {
      const next = (counters.get(key) ?? 0) + 1;
      counters.set(key, next);
      return next;
    },
    expire: async () => 1,
  } as unknown as Redis;

  const mockSubscriber = {
    on: () => mockSubscriber,
  } as unknown as Redis;

  const mockPool = {
    query: async () => ({ rows: [], rowCount: 0 }),
  } as unknown as Pool;

  const app = buildApp({
    logger: false,
    probes: {
      checkPostgres: async () => true,
      checkRedis: async () => true,
      checkMinio: async () => true,
    },
    pool: mockPool,
    redis: mockRedis,
    redisSubscriber: mockSubscriber,
  });

  try {
    const beforeLookupFailures = await readCounterValue(orderLookupFailuresCounter);

    const healthRes = await app.inject({ method: 'GET', url: '/healthz' });
    assert.equal(healthRes.statusCode, 200);

    const lookupRes = await app.inject({
      method: 'GET',
      url: '/api/v1/orders/lookup/SGC-ZZZZZZ',
    });
    assert.equal(lookupRes.statusCode, 404);

    const unmatchedRes = await app.inject({
      method: 'GET',
      url: '/api/v1/nonexistent-high-cardinality-path/12345',
    });
    assert.equal(unmatchedRes.statusCode, 404);

    const afterLookupFailures = await readCounterValue(orderLookupFailuresCounter);
    assert.equal(afterLookupFailures, beforeLookupFailures + 1);

    const metricsRes = await app.inject({ method: 'GET', url: '/metrics' });
    assert.equal(metricsRes.statusCode, 200);
    assert.equal(metricsRes.headers['content-type'], metricsRegistry.contentType);
    assert.match(String(metricsRes.headers['content-type']), /^text\/plain/);

    const body = metricsRes.body;
    assert.match(body, /^# TYPE process_cpu_/m);
    assert.match(
      body,
      /http_request_duration_seconds_count\{method="GET",route="\/healthz",status_code="200"\}\s+[1-9]\d*/,
    );
    assert.match(
      body,
      /http_request_duration_seconds_count\{method="GET",route="\/api\/v1\/orders\/lookup\/:receiptCode",status_code="404"\}\s+[1-9]\d*/,
    );
    assert.match(
      body,
      /http_request_duration_seconds_count\{method="GET",route="unmatched",status_code="404"\}\s+[1-9]\d*/,
    );
    assert.equal(body.includes('/api/v1/nonexistent-high-cardinality-path/12345'), false);
    assert.match(body, /^orders_auto_cancelled_total\s+\d+/m);
    assert.match(body, /^order_lookup_failures_total\s+[1-9]\d*/m);
  } finally {
    await app.close();
  }
});
