import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import type { ReadinessProbes } from '../../src/infra/readiness.js';

async function requestRoute(
  path: '/healthz' | '/readyz',
  probes: Omit<ReadinessProbes, 'close'>,
): Promise<{ status: number; body: unknown }> {
  const app = buildApp({ logger: false, probes });
  try {
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const res = await fetch(`${address}${path}`);
    return { status: res.status, body: await res.json() };
  } finally {
    await app.close();
  }
}

describe('health and readiness routes', () => {
  it('GET /healthz returns 200 ok', async () => {
    const res = await requestRoute('/healthz', {
      checkPostgres: async () => true,
      checkRedis: async () => true,
      checkMinio: async () => true,
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', service: 'starsglu-backend' });
  });

  it('GET /readyz returns 200 when postgres, redis, and minio pass', async () => {
    const res = await requestRoute('/readyz', {
      checkPostgres: async () => true,
      checkRedis: async () => true,
      checkMinio: async () => true,
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ready',
      checks: { postgres: true, redis: true, minio: true },
    });
  });

  it('GET /readyz returns 503 when any dependency probe fails', async () => {
    const res = await requestRoute('/readyz', {
      checkPostgres: async () => true,
      checkRedis: async () => false,
      checkMinio: async () => true,
    });

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: 'not_ready',
      checks: { postgres: true, redis: false, minio: true },
    });
  });

  it('emits Helmet security headers (M-02) and enforces strict CORS_ORIGINS allowlist on REST (H-01)', async () => {
    const app = buildApp({
      logger: false,
      probes: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
        checkMinio: async () => true,
      },
    });
    try {
      const address = await app.listen({ port: 0, host: '127.0.0.1' });

      const allowedRes = await fetch(`${address}/healthz`, {
        headers: { origin: 'http://localhost:5173' },
      });
      expect(allowedRes.status).toBe(200);
      expect(allowedRes.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
      expect(allowedRes.headers.get('access-control-allow-credentials')).toBe('true');
      expect(allowedRes.headers.get('x-frame-options')).toBe('DENY');
      expect(allowedRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(allowedRes.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
      expect(allowedRes.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(allowedRes.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");

      const untrustedRes = await fetch(`${address}/healthz`, {
        headers: { origin: 'https://evil.starsglu.id' },
      });
      expect(untrustedRes.status).toBe(200);
      expect(untrustedRes.headers.get('access-control-allow-origin')).toBeNull();
      expect(untrustedRes.headers.get('access-control-allow-credentials')).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('GET /metrics exposes Prometheus text format with request histogram, lookup failures, and auto-cancel counter', async () => {
    const app = buildApp({
      logger: false,
      probes: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
        checkMinio: async () => true,
      },
    });
    try {
      const address = await app.listen({ port: 0, host: '127.0.0.1' });

      const healthRes = await fetch(`${address}/healthz`);
      expect(healthRes.status).toBe(200);

      const lookupRes = await fetch(`${address}/api/v1/orders/lookup/SGC-ZZZZZZ`);
      expect(lookupRes.status).toBe(404);

      const metricsRes = await fetch(`${address}/metrics`);
      expect(metricsRes.status).toBe(200);
      expect(metricsRes.headers.get('content-type')).toMatch(/^text\/plain/);

      const body = await metricsRes.text();
      expect(body).toContain('http_request_duration_seconds_count');
      expect(body).toMatch(
        /http_request_duration_seconds_count\{method="GET",route="\/api\/v1\/orders\/lookup\/:receiptCode",status_code="404"\}\s+[1-9]\d*/,
      );
      expect(body).toMatch(/^orders_auto_cancelled_total\s+\d+/m);
      expect(body).toMatch(/^order_lookup_failures_total\s+[1-9]\d*/m);
    } finally {
      await app.starsgluInfra.redis
        .del('ratelimit:lookup-fail:127.0.0.1', 'ratelimit:lookup-fail:global')
        .catch(() => {});
      await app.close();
    }
  });
});
