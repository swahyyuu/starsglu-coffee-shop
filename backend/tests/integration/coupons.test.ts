import assert from 'node:assert/strict';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CouponDto, DeleteCouponResponse } from '@starsglu/contracts';
import { buildApp } from '../../src/app.js';
import { createPgPool } from '../../src/infra/db.js';
import { runMigrations } from '../../src/infra/migrate.js';
import { createRedisClients } from '../../src/infra/redis.js';
import { seedDatabase } from '../../src/infra/seed.js';
import { loginStaffWithTotp, TEST_TOTP_SECRETS } from './authTestHelper.js';

describe('Admin Coupon Deletion & Audit Trail (Batch 2.5M Item #3)', () => {
  const pool = createPgPool();
  const redis = createRedisClients();
  const app = buildApp({ logger: false, pool, redis: redis.client });

  let baseUrl = '';
  let adminCookie = '';
  let cashierCookie = '';
  const createdCouponCodes: string[] = [];

  beforeAll(async () => {
    await runMigrations(pool);
    await seedDatabase(pool);
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });

    const adminAuth = await loginStaffWithTotp(
      baseUrl,
      'admin',
      'StarsGluAdmin#2026',
      TEST_TOTP_SECRETS.admin,
    );
    adminCookie = adminAuth.cookie;

    const cashierAuth = await loginStaffWithTotp(
      baseUrl,
      'cashier',
      'StarsGluCashier#2026',
      TEST_TOTP_SECRETS.cashier,
    );
    cashierCookie = cashierAuth.cookie;
  });

  afterAll(async () => {
    for (const code of createdCouponCodes) {
      await pool.query(`DELETE FROM coupon_audit_logs WHERE coupon_code = $1`, [code]);
      await pool.query(`DELETE FROM coupons WHERE code = $1`, [code]);
    }
    await app.close();
    await redis.close();
    await pool.end();
  });

  it('enforces ADMIN/DEVELOPER RBAC and logs COUPON_DELETED on delete', async () => {
    const code = `DELTEST${Date.now().toString().slice(-5)}`;
    createdCouponCodes.push(code);

    const createRes = await fetch(`${baseUrl}/api/v1/admin/coupons`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({
        code,
        discount_type: 'PERCENT',
        discount_value: 15,
        min_subtotal_idr: 30000,
        max_discount_idr: 15000,
        max_uses: 20,
        starts_at: '2026-01-01T00:00:00Z',
        expires_at: '2027-12-31T23:59:59Z',
        is_active: true,
        terms_description: null,
        conditions_json: [],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as CouponDto;

    // CASHIER cannot delete coupons -> 403
    const cashierDelRes = await fetch(`${baseUrl}/api/v1/admin/coupons/${created.id}`, {
      method: 'DELETE',
      headers: { cookie: cashierCookie },
    });
    expect(cashierDelRes.status).toBe(403);

    // ADMIN deletes coupon -> 200 + COUPON_DELETED audit row
    const adminDelRes = await fetch(`${baseUrl}/api/v1/admin/coupons/${created.id}`, {
      method: 'DELETE',
      headers: { cookie: adminCookie },
    });
    expect(adminDelRes.status).toBe(200);
    const body = (await adminDelRes.json()) as DeleteCouponResponse;
    expect(body).toEqual({
      deleted: true,
      id: created.id,
      code,
    });

    const checkCoupon = await pool.query(`SELECT id FROM coupons WHERE id = $1`, [created.id]);
    expect(checkCoupon.rowCount).toBe(0);

    const auditRes = await pool.query<{
      action: string;
      coupon_code: string;
      actor_username: string;
    }>(
      `SELECT action, coupon_code, actor_username
       FROM coupon_audit_logs
       WHERE coupon_code = $1`,
      [code],
    );
    expect(auditRes.rowCount).toBe(1);
    expect(auditRes.rows[0]).toEqual({
      action: 'COUPON_DELETED',
      coupon_code: code,
      actor_username: 'admin',
    });

    // Deleting again returns 404
    const missingRes = await fetch(`${baseUrl}/api/v1/admin/coupons/${created.id}`, {
      method: 'DELETE',
      headers: { cookie: adminCookie },
    });
    expect(missingRes.status).toBe(404);
  });
});
