import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  INVOICE_NUMBER_REGEX,
  SGC_CODE_REGEX,
  type OrderDto,
  type SseOrderEvent,
  type VerifyPaymentResponse,
} from '@starsglu/contracts';
import { buildApp } from '../../src/app.js';
import { createPgPool } from '../../src/infra/db.js';
import { runMigrations } from '../../src/infra/migrate.js';
import { createRedisClients } from '../../src/infra/redis.js';
import { seedDatabase } from '../../src/infra/seed.js';
import { loginStaffWithTotp, TEST_TOTP_SECRETS } from './authTestHelper.js';

describe('Cashier POS SSE Stream, Unpaid Edit, Availability Guard, Dibuletin & Invoicing (US-12)', () => {
  const pool = createPgPool();
  const redis = createRedisClients();
  const app = buildApp({ logger: false, pool, redis: redis.client });

  let baseUrl = '';
  let devCookie = '';
  let adminCookie = '';
  let cashierCookie = '';

  const createdOrderIds: string[] = [];
  const createdProductIds: string[] = [];

  const CAT_COFFEE_ID = '11111111-1111-4111-8111-111111111101';
  const PROD_CAPPUCCINO_ID = '22222222-2222-4222-8222-222222222201'; // Rp 32.000
  const PROD_SIGNATURE_ID = '22222222-2222-4222-8222-222222222202'; // Rp 30.000
  const PROD_CROISSANT_ID = '22222222-2222-4222-8222-222222222205'; // Rp 24.000
  const COUPON_STARS20_ID = '33333333-3333-4333-8333-333333333301';
  const COUPON_PASTRYCOMBO_ID = '33333333-3333-4333-8333-333333333303';

  beforeAll(async () => {
    await runMigrations(pool);
    await seedDatabase(pool);
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1', 'ratelimit:lookup-fail:127.0.0.1');

    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });

    const devAuth = await loginStaffWithTotp(
      baseUrl,
      'developer',
      'StarsGluDev#2026',
      TEST_TOTP_SECRETS.developer,
    );
    devCookie = devAuth.cookie;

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
    if (createdOrderIds.length > 0) {
      await pool.query(`DELETE FROM invoices WHERE order_id = ANY($1::uuid[])`, [createdOrderIds]);
      await pool.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (createdProductIds.length > 0) {
      await pool.query(`DELETE FROM products WHERE id = ANY($1::uuid[])`, [createdProductIds]);
    }
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1', 'ratelimit:lookup-fail:127.0.0.1');
    await app.close();
    await redis.close();
    await pool.end();
  });

  it('requires authentication on cashier order routes, blocks ADMIN (403), allows CASHIER & DEVELOPER (200)', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/v1/cashier/orders`);
    expect(unauthRes.status).toBe(401);

    const adminForbiddenRes = await fetch(`${baseUrl}/api/v1/cashier/orders`, {
      headers: { cookie: adminCookie },
    });
    expect(adminForbiddenRes.status).toBe(403);

    const devOrdersRes = await fetch(`${baseUrl}/api/v1/cashier/orders`, {
      headers: { cookie: devCookie },
    });
    expect(devOrdersRes.status).toBe(200);

    const walkInRes = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        table_code: 'COUNTER',
        customer_name: 'Walk-In Tari',
        payment_method: 'CASH',
        items: [{ product_id: PROD_CAPPUCCINO_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(walkInRes.status).toBe(201);
    const walkInOrder = (await walkInRes.json()) as OrderDto;
    createdOrderIds.push(walkInOrder.id);

    expect(walkInOrder.source).toBe('CASHIER_WALK_IN');
    expect(walkInOrder.table_code).toBe('COUNTER');
    expect(walkInOrder.order_status).toBe('WAITING_PAYMENT');
    expect(walkInOrder.slip_code).toMatch(/^SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
    expect(walkInOrder.receipt_lookup_code).toBe(walkInOrder.slip_code);

    const listRes = await fetch(`${baseUrl}/api/v1/cashier/orders`, {
      headers: { cookie: cashierCookie },
    });
    expect(listRes.status).toBe(200);
    const queue = (await listRes.json()) as OrderDto[];
    expect(queue.some((o) => o.id === walkInOrder.id)).toBe(true);
  });

  it('validates unpaid edits, detaches ineligible coupon restoring quota, writes audit diff, and blocks paid edits (Review Focus #3)', async () => {
    const couponBeforeRes = await pool.query<{ used_count: number }>(
      `SELECT used_count FROM coupons WHERE id = $1`,
      [COUPON_STARS20_ID],
    );
    const usedBefore = couponBeforeRes.rows[0]!.used_count;

    // Create unpaid walk-in order totaling Rp 64.000 with STARS20 (min_subtotal_idr = 50.000)
    const createRes = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        table_code: 'T04',
        customer_name: 'Sinta',
        payment_method: 'CASH',
        coupon_code: 'STARS20',
        items: [{ product_id: PROD_CAPPUCCINO_ID, option_ids: [], quantity: 2 }],
      }),
    });
    expect(createRes.status).toBe(201);
    const order = (await createRes.json()) as OrderDto;
    createdOrderIds.push(order.id);

    const couponAfterCreate = await pool.query<{ used_count: number }>(
      `SELECT used_count FROM coupons WHERE id = $1`,
      [COUPON_STARS20_ID],
    );
    expect(couponAfterCreate.rows[0]!.used_count).toBe(usedBefore + 1);

    // 1. Empty items array -> 400 EMPTY_ORDER_ITEMS
    const emptyRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/items`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({ items: [] }),
    });
    expect(emptyRes.status).toBe(400);
    const emptyErr = (await emptyRes.json()) as { error: { code: string } };
    expect(emptyErr.error.code).toBe('EMPTY_ORDER_ITEMS');

    // 2. Edit down to 1x Cappuccino Latte (Rp 32.000 < 50.000 min spend) -> detaches STARS20, restores quota, recalculates 11% tax on (32.000 + 2.000 service = 34.000 -> tax 3.740)
    const editRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/items`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        coupon_code: 'STARS20',
        items: [{ product_id: PROD_CAPPUCCINO_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(editRes.status).toBe(200);
    const edited = (await editRes.json()) as OrderDto;
    expect(edited.coupon_id).toBeNull();
    expect(edited.coupon_code_snapshot).toBeNull();
    expect(edited.subtotal_idr).toBe(32_000);
    expect(edited.discount_idr).toBe(0);
    expect(edited.service_charge_idr).toBe(2_000);
    expect(edited.taxable_idr).toBe(34_000);
    expect(edited.tax_idr).toBe(3_740);
    expect(edited.pre_rounding_total_idr).toBe(37_740);
    expect(edited.coupon_detached_reason).toBeTruthy();

    const couponAfterDetach = await pool.query<{ used_count: number }>(
      `SELECT used_count FROM coupons WHERE id = $1`,
      [COUPON_STARS20_ID],
    );
    expect(couponAfterDetach.rows[0]!.used_count).toBe(usedBefore);

    // Verify ORDER_EDITED_BY_CASHIER audit log contains exact before & after snapshots
    const auditRes = await pool.query<{
      action: string;
      before_snapshot_json: Record<string, unknown>;
      after_snapshot_json: Record<string, unknown>;
    }>(
      `SELECT action, before_snapshot_json, after_snapshot_json
       FROM order_audit_logs
       WHERE order_id = $1 AND action = 'ORDER_EDITED_BY_CASHIER'`,
      [order.id],
    );
    expect(auditRes.rowCount).toBe(1);
    expect(auditRes.rows[0]!.before_snapshot_json.subtotal_idr).toBe(64_000);
    expect(auditRes.rows[0]!.after_snapshot_json.subtotal_idr).toBe(32_000);

    // 3. Pay order then verify PUT /items returns 409 ORDER_IMMUTABLE
    const payRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/verify-payment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        availability_confirmed: true,
        confirmed_payment_method: 'QR',
        apply_cash_rounding: false,
        cash_received_idr: null,
        payment_reference: 'QRIS-IMMUTABLE-CHECK',
      }),
    });
    expect(payRes.status).toBe(200);

    const immutableRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/items`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(immutableRes.status).toBe(409);
    const immutableErr = (await immutableRes.json()) as { error: { code: string } };
    expect(immutableErr.error.code).toBe('ORDER_IMMUTABLE');
  });

  it('enforces pay-first guard on PATCH /status and restores coupon quota on unpaid cancel', async () => {
    const couponBeforeRes = await pool.query<{ used_count: number }>(
      `SELECT used_count FROM coupons WHERE id = $1`,
      [COUPON_STARS20_ID],
    );
    const usedBefore = couponBeforeRes.rows[0]!.used_count;

    const createRes = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        table_code: 'T05',
        customer_name: 'Bayu',
        payment_method: 'CASH',
        coupon_code: 'STARS20',
        items: [{ product_id: PROD_CAPPUCCINO_ID, option_ids: [], quantity: 2 }],
      }),
    });
    expect(createRes.status).toBe(201);
    const order = (await createRes.json()) as OrderDto;
    createdOrderIds.push(order.id);

    // WAITING_PAYMENT -> IN_PROGRESS must fail with 409 PAYMENT_REQUIRED
    const payFirstRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/status`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({ order_status: 'IN_PROGRESS' }),
    });
    expect(payFirstRes.status).toBe(409);
    const payFirstErr = (await payFirstRes.json()) as { error: { code: string } };
    expect(payFirstErr.error.code).toBe('PAYMENT_REQUIRED');

    // CANCELLED without cancel_reason -> 400
    const missingReasonRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/status`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({ order_status: 'CANCELLED' }),
    });
    expect(missingReasonRes.status).toBe(400);

    // CANCELLED with cancel_reason -> 200 and restores coupon quota
    const cancelRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/status`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        order_status: 'CANCELLED',
        cancel_reason: 'Customer changed mind',
      }),
    });
    expect(cancelRes.status).toBe(200);
    const cancelled = (await cancelRes.json()) as OrderDto;
    expect(cancelled.order_status).toBe('CANCELLED');
    expect(cancelled.cancel_reason).toBe('Customer changed mind');

    const couponAfterCancel = await pool.query<{ used_count: number }>(
      `SELECT used_count FROM coupons WHERE id = $1`,
      [COUPON_STARS20_ID],
    );
    expect(couponAfterCancel.rows[0]!.used_count).toBe(usedBefore);
  });

  it('verifies payment with availability guard, Dibuletin rounding, denominations, WIB invoice, and /check-order lookup (Review Focus #1 & #4)', async () => {
    // Create an isolated product priced at Rp 61.742 + Rp 2.000 service charge = Rp 63.742 -> 11% tax = 7.012 -> pre_rounding_total_idr = 70.754
    const prodRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        category_id: CAT_COFFEE_ID,
        name: `Dibuletin Spec Latte ${Date.now()}`,
        description: 'PRD FR-10 exact math fixture',
        price_idr: 61_742,
        is_available: true,
        option_groups: [],
      }),
    });
    expect(prodRes.status).toBe(201);
    const specialProd = (await prodRes.json()) as { id: string };
    createdProductIds.push(specialProd.id);

    const createOrderRes = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        table_code: 'T09',
        customer_name: 'Dewi Rounding',
        payment_method: 'CASH',
        items: [{ product_id: specialProd.id, option_ids: [], quantity: 1 }],
      }),
    });
    expect(createOrderRes.status).toBe(201);
    const order = (await createOrderRes.json()) as OrderDto;
    createdOrderIds.push(order.id);
    expect(order.service_charge_idr).toBe(2_000);
    expect(order.pre_rounding_total_idr).toBe(70_754);

    // 1. availability_confirmed: false -> 400 AVAILABILITY_CONFIRMATION_REQUIRED
    const noConfirmRes = await fetch(
      `${baseUrl}/api/v1/cashier/orders/${order.id}/verify-payment`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cashierCookie },
        body: JSON.stringify({
          availability_confirmed: false,
          confirmed_payment_method: 'CASH',
          apply_cash_rounding: true,
          cash_received_idr: 100_000,
        }),
      },
    );
    expect(noConfirmRes.status).toBe(400);
    const noConfirmErr = (await noConfirmRes.json()) as { error: { code: string } };
    expect(noConfirmErr.error.code).toBe('AVAILABILITY_CONFIRMATION_REQUIRED');

    // 2. CASH with insufficient cash -> 400 INSUFFICIENT_CASH
    const lowCashRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/verify-payment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        availability_confirmed: true,
        confirmed_payment_method: 'CASH',
        apply_cash_rounding: true,
        cash_received_idr: 70_000,
      }),
    });
    expect(lowCashRes.status).toBe(400);
    const lowCashErr = (await lowCashRes.json()) as { error: { code: string } };
    expect(lowCashErr.error.code).toBe('INSUFFICIENT_CASH');

    // 3. Valid CASH + Dibuletin: Yes with 100.000 -> +246 -> 71.000 -> change 29.000 -> [20k:1, 5k:1, 2k:2]
    const verifyRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/verify-payment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        availability_confirmed: true,
        confirmed_payment_method: 'CASH',
        apply_cash_rounding: true,
        cash_received_idr: 100_000,
        payment_reference: null,
      }),
    });
    expect(verifyRes.status).toBe(200);
    const verified = (await verifyRes.json()) as VerifyPaymentResponse;
    expect(verified.order.order_status).toBe('PAID');
    expect(verified.order.payment_status).toBe('PAID');
    expect(verified.order.service_charge_idr).toBe(2_000);
    expect(verified.order.rounding_adjustment_idr).toBe(246);
    expect(verified.order.final_total_idr).toBe(71_000);
    expect(verified.invoice.service_charge_idr).toBe(2_000);
    expect(verified.invoice.net_product_sales_idr).toBe(61_742);
    expect(verified.invoice.rounding_nominal_idr).toBe(246);
    expect(verified.invoice.final_total_idr).toBe(71_000);
    expect(verified.invoice.cash_received_idr).toBe(100_000);
    expect(verified.invoice.cash_change_idr).toBe(29_000);
    expect(verified.denominations).toEqual([
      { denomination: 20_000, count: 1 },
      { denomination: 5_000, count: 1 },
      { denomination: 2_000, count: 2 },
    ]);
    expect(verified.unbreakable_remainder_idr).toBe(0);
    expect(SGC_CODE_REGEX.test(verified.invoice.receipt_lookup_code)).toBe(true);
    expect(verified.invoice.receipt_lookup_code).toBe(order.slip_code);
    expect(verified.order.receipt_lookup_code).toBe(order.slip_code);
    expect(INVOICE_NUMBER_REGEX.test(verified.invoice.invoice_number)).toBe(true);

    // /check-order lookup returns 200 for newly paid order
    const lookupRes = await fetch(
      `${baseUrl}/api/v1/orders/lookup/${verified.invoice.receipt_lookup_code}`,
    );
    expect(lookupRes.status).toBe(200);
    const lookedUp = (await lookupRes.json()) as OrderDto;
    expect(lookedUp.id).toBe(order.id);

    // 4. QR with apply_cash_rounding: true forces rounding_adjustment_idr: 0
    const qrOrderRes = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        table_code: 'T10',
        customer_name: 'QR Rounding Test',
        payment_method: 'QR',
        items: [{ product_id: specialProd.id, option_ids: [], quantity: 1 }],
      }),
    });
    expect(qrOrderRes.status).toBe(201);
    const qrOrder = (await qrOrderRes.json()) as OrderDto;
    createdOrderIds.push(qrOrder.id);

    const qrVerifyRes = await fetch(
      `${baseUrl}/api/v1/cashier/orders/${qrOrder.id}/verify-payment`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cashierCookie },
        body: JSON.stringify({
          availability_confirmed: true,
          confirmed_payment_method: 'QR',
          apply_cash_rounding: true,
          cash_received_idr: null,
          payment_reference: 'QRIS-OK',
        }),
      },
    );
    expect(qrVerifyRes.status).toBe(200);
    const qrVerified = (await qrVerifyRes.json()) as VerifyPaymentResponse;
    expect(qrOrder.unique_payment_code_idr).toBeGreaterThanOrEqual(1);
    expect(qrOrder.unique_payment_code_idr).toBeLessThanOrEqual(199);
    expect(qrVerified.order.rounding_adjustment_idr).toBe(0);
    expect(qrVerified.order.unique_payment_code_idr).toBe(qrOrder.unique_payment_code_idr);
    expect(qrVerified.order.final_total_idr).toBe(70_754 + qrOrder.unique_payment_code_idr);
    expect(qrVerified.invoice.rounding_nominal_idr).toBe(0);
    expect(qrVerified.invoice.unique_payment_code_idr).toBe(qrOrder.unique_payment_code_idr);
    expect(qrVerified.invoice.final_total_idr).toBe(70_754 + qrOrder.unique_payment_code_idr);

    // 5. Exact Rp 500 multiple (48.000 + 2.000 service = 50.000 -> 55.500) with apply_cash_rounding: true produces rounding_adjustment_idr: 0
    const exactProdRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        category_id: CAT_COFFEE_ID,
        name: `Exact 500 Multiple ${Date.now()}`,
        description: '55.500 after service charge and 11% tax',
        price_idr: 48_000,
        is_available: true,
        option_groups: [],
      }),
    });
    expect(exactProdRes.status).toBe(201);
    const exactProd = (await exactProdRes.json()) as { id: string };
    createdProductIds.push(exactProd.id);

    const exactOrderRes = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        table_code: 'T11',
        customer_name: 'Exact 500 Guest',
        payment_method: 'CASH',
        items: [{ product_id: exactProd.id, option_ids: [], quantity: 1 }],
      }),
    });
    expect(exactOrderRes.status).toBe(201);
    const exactOrder = (await exactOrderRes.json()) as OrderDto;
    createdOrderIds.push(exactOrder.id);
    expect(exactOrder.pre_rounding_total_idr).toBe(55_500);

    const exactVerifyRes = await fetch(
      `${baseUrl}/api/v1/cashier/orders/${exactOrder.id}/verify-payment`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cashierCookie },
        body: JSON.stringify({
          availability_confirmed: true,
          confirmed_payment_method: 'CASH',
          apply_cash_rounding: true,
          cash_received_idr: 60_000,
        }),
      },
    );
    expect(exactVerifyRes.status).toBe(200);
    const exactVerified = (await exactVerifyRes.json()) as VerifyPaymentResponse;
    expect(exactVerified.order.rounding_adjustment_idr).toBe(0);
    expect(exactVerified.order.final_total_idr).toBe(55_500);
    expect(exactVerified.invoice.cash_change_idr).toBe(4_500);
  });

  it('enforces single-winner concurrency on verify-payment (1x 200, 1x 409 ALREADY_PAID)', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        table_code: 'T12',
        customer_name: 'Concurrent Pay Guest',
        payment_method: 'QR',
        items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(createRes.status).toBe(201);
    const order = (await createRes.json()) as OrderDto;
    createdOrderIds.push(order.id);

    const verifyPayload = JSON.stringify({
      availability_confirmed: true,
      confirmed_payment_method: 'QR',
      apply_cash_rounding: false,
      cash_received_idr: null,
      payment_reference: 'CONCURRENT-QR',
    });

    const [resA, resB] = await Promise.all([
      fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/verify-payment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cashierCookie },
        body: verifyPayload,
      }),
      fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/verify-payment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cashierCookie },
        body: verifyPayload,
      }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const loserRes = resA.status === 409 ? resA : resB;
    const loserErr = (await loserRes.json()) as { error: { code: string } };
    expect(loserErr.error.code).toBe('ALREADY_PAID');
  });

  it('advances fulfillment PAID -> IN_PROGRESS -> READY -> COMPLETED and streams SSE events', async () => {
    const sseAbort = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/v1/cashier/orders/stream`, {
      headers: { cookie: cashierCookie },
      signal: sseAbort.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    expect(sseRes.headers.get('cache-control')).toContain('no-cache');
    expect(sseRes.headers.get('x-accel-buffering')).toBe('no');

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    const collectedEvents: SseOrderEvent[] = [];
    let buffer = '';

    const pump = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            const dataLine = frame
              .split('\n')
              .find((line) => line.startsWith('data: '));
            if (dataLine) {
              collectedEvents.push(JSON.parse(dataLine.slice(6)) as SseOrderEvent);
            }
          }
        }
      } catch {
        // Stream aborted cleanly at end of test
      }
    })();

    try {
      const createRes = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cashierCookie },
        body: JSON.stringify({
          table_code: 'T15',
          customer_name: 'SSE Stream Guest',
          payment_method: 'QR',
          items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
        }),
      });
      expect(createRes.status).toBe(201);
      const order = (await createRes.json()) as OrderDto;
      createdOrderIds.push(order.id);

      const payRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/verify-payment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cashierCookie },
        body: JSON.stringify({
          availability_confirmed: true,
          confirmed_payment_method: 'QR',
          apply_cash_rounding: false,
          cash_received_idr: null,
        }),
      });
      expect(payRes.status).toBe(200);

      for (const nextStatus of ['IN_PROGRESS', 'READY', 'COMPLETED'] as const) {
        const stepRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${order.id}/status`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: cashierCookie },
          body: JSON.stringify({ order_status: nextStatus }),
        });
        expect(stepRes.status).toBe(200);
        const updated = (await stepRes.json()) as OrderDto;
        expect(updated.order_status).toBe(nextStatus);
      }

      // Wait briefly for Redis Pub/Sub events to flush over SSE
      const deadline = Date.now() + 2_000;
      while (Date.now() < deadline) {
        const typesForOrder = collectedEvents
          .filter((e) => e.order_id === order.id)
          .map((e) => e.type);
        if (
          typesForOrder.includes('ORDER_CREATED') &&
          typesForOrder.includes('ORDER_PAID') &&
          typesForOrder.includes('ORDER_STATUS_CHANGED')
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }

      const typesForOrder = collectedEvents
        .filter((e) => e.order_id === order.id)
        .map((e) => e.type);
      expect(typesForOrder).toContain('ORDER_CREATED');
      expect(typesForOrder).toContain('ORDER_PAID');
      expect(typesForOrder).toContain('ORDER_STATUS_CHANGED');
    } finally {
      sseAbort.abort();
      await pump;
    }
  });

  it('enforces store settings RBAC (401/403/200), TAKE_AWAY service charge, and PASTRYCOMBO auto-detach on unpaid edit', async () => {
    // 1. Settings RBAC & update
    const unauthSettings = await fetch(`${baseUrl}/api/v1/admin/settings`);
    expect(unauthSettings.status).toBe(401);

    const cashierSettings = await fetch(`${baseUrl}/api/v1/admin/settings`, {
      headers: { cookie: cashierCookie },
    });
    expect(cashierSettings.status).toBe(403);

    const publicSettings = await fetch(`${baseUrl}/api/v1/settings/public`);
    expect(publicSettings.status).toBe(200);
    expect((await publicSettings.json()) as { service_charge_idr: number }).toEqual({
      service_charge_idr: 2_000,
    });

    try {
      const updateRes = await fetch(`${baseUrl}/api/v1/admin/settings`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ service_charge_idr: 3_000 }),
      });
      expect(updateRes.status).toBe(200);
      expect(((await updateRes.json()) as { service_charge_idr: number }).service_charge_idr).toBe(
        3_000,
      );

      // TAKE_AWAY walk-in picks up updated 3.000 service charge
      const takeAwayRes = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cashierCookie },
        body: JSON.stringify({
          table_code: 'TAKE_AWAY',
          customer_name: 'Take Away Guest',
          payment_method: 'QR',
          coupon_code: 'PASTRYCOMBO',
          items: [
            { product_id: PROD_CAPPUCCINO_ID, option_ids: [], quantity: 1 },
            { product_id: PROD_CROISSANT_ID, option_ids: [], quantity: 1 },
          ],
        }),
      });
      expect(takeAwayRes.status).toBe(201);
      const takeAwayOrder = (await takeAwayRes.json()) as OrderDto;
      createdOrderIds.push(takeAwayOrder.id);
      expect(takeAwayOrder.table_code).toBe('TAKE_AWAY');
      expect(takeAwayOrder.service_charge_idr).toBe(3_000);
      expect(takeAwayOrder.discount_idr).toBe(8_400);

      // Removing Butter Croissant breaks PASTRYCOMBO T&C -> auto-detaches coupon & restores quota
      const detachRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${takeAwayOrder.id}/items`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: cashierCookie },
        body: JSON.stringify({
          coupon_code: 'PASTRYCOMBO',
          items: [{ product_id: PROD_CAPPUCCINO_ID, option_ids: [], quantity: 1 }],
        }),
      });
      expect(detachRes.status).toBe(200);
      const detached = (await detachRes.json()) as OrderDto;
      expect(detached.coupon_id).toBeNull();
      expect(detached.coupon_code_snapshot).toBeNull();
      expect(detached.service_charge_idr).toBe(3_000);
      expect(detached.coupon_detached_reason).toContain('Pastries');

      const comboAfter = await pool.query<{ used_count: number }>(
        `SELECT used_count FROM coupons WHERE id = $1`,
        [COUPON_PASTRYCOMBO_ID],
      );
      expect(comboAfter.rows[0]?.used_count).toBe(0);
    } finally {
      await fetch(`${baseUrl}/api/v1/admin/settings`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: devCookie },
        body: JSON.stringify({ service_charge_idr: 2_000 }),
      });
    }
  });

  it('returns PaymentGatewayAdapter qris_charge on QR walk-in, sorts PAID orders FIFO, and rejects cancelling non-WAITING_PAYMENT orders with 409 ORDER_IMMUTABLE (Items #12, #17, #18)', async () => {
    // 1. Walk-in QR order returns PaymentGatewayAdapter qris_charge payload
    const qrWalkInRes = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        table_code: 'TAKE_AWAY',
        customer_name: 'QR Walk-In A',
        payment_method: 'QR',
        items: [{ product_id: PROD_CAPPUCCINO_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(qrWalkInRes.status).toBe(201);
    const qrOrderA = (await qrWalkInRes.json()) as OrderDto;
    createdOrderIds.push(qrOrderA.id);
    expect(qrOrderA.unique_payment_code_idr).toBeGreaterThanOrEqual(1);
    expect(qrOrderA.unique_payment_code_idr).toBeLessThanOrEqual(199);
    expect(qrOrderA.qris_charge?.provider).toBe('STARSGLU_LOCAL_QRIS');
    expect(qrOrderA.qris_charge?.unique_payment_code_idr).toBe(qrOrderA.unique_payment_code_idr);
    expect(qrOrderA.qris_charge?.total_payable_idr).toBe(qrOrderA.final_total_idr);
    expect(qrOrderA.qris_charge?.qr_payload).toContain('STARSGLU CAFE');
    expect(qrOrderA.qris_charge?.qr_payload).toContain(qrOrderA.slip_code);
    expect(qrOrderA.qris_charge?.qr_payload).toContain(String(qrOrderA.final_total_idr));
    expect(qrOrderA.qris_charge?.provider_ref).toContain(qrOrderA.slip_code);

    // 2. Second order paid first vs first order paid second -> Paid / Queue returns strict FIFO (paid_at ASC)
    const qrWalkInRes2 = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        table_code: 'T02',
        customer_name: 'QR Walk-In B',
        payment_method: 'QR',
        items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(qrWalkInRes2.status).toBe(201);
    const qrOrderB = (await qrWalkInRes2.json()) as OrderDto;
    createdOrderIds.push(qrOrderB.id);

    // Pay B first, then A
    const payB = await fetch(`${baseUrl}/api/v1/cashier/orders/${qrOrderB.id}/verify-payment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        availability_confirmed: true,
        confirmed_payment_method: 'QR',
        apply_cash_rounding: false,
        cash_received_idr: null,
      }),
    });
    expect(payB.status).toBe(200);

    await new Promise((r) => setTimeout(r, 25));
    const payA = await fetch(`${baseUrl}/api/v1/cashier/orders/${qrOrderA.id}/verify-payment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        availability_confirmed: true,
        confirmed_payment_method: 'QR',
        apply_cash_rounding: false,
        cash_received_idr: null,
      }),
    });
    expect(payA.status).toBe(200);

    const queueRes = await fetch(`${baseUrl}/api/v1/cashier/orders`, {
      headers: { cookie: cashierCookie },
    });
    expect(queueRes.status).toBe(200);
    const queue = (await queueRes.json()) as OrderDto[];
    const paidQueueIds = queue.filter((o) => o.order_status === 'PAID').map((o) => o.id);
    const idxB = paidQueueIds.indexOf(qrOrderB.id);
    const idxA = paidQueueIds.indexOf(qrOrderA.id);
    expect(idxB).toBeGreaterThanOrEqual(0);
    expect(idxA).toBeGreaterThan(idxB);

    // 3. Attempting to cancel PAID (or IN_PROGRESS/READY/COMPLETED) fails with 409 ORDER_IMMUTABLE
    const cancelPaidCashier = await fetch(
      `${baseUrl}/api/v1/cashier/orders/${qrOrderA.id}/status`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: cashierCookie },
        body: JSON.stringify({ order_status: 'CANCELLED', cancel_reason: 'Test block' }),
      },
    );
    expect(cancelPaidCashier.status).toBe(409);
    expect(((await cancelPaidCashier.json()) as { error: { code: string } }).error.code).toBe(
      'ORDER_IMMUTABLE',
    );

    const cancelPaidAdmin = await fetch(`${baseUrl}/api/v1/admin/orders/${qrOrderA.id}/cancel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ cancel_reason: 'Admin block on paid' }),
    });
    expect(cancelPaidAdmin.status).toBe(409);
    expect(((await cancelPaidAdmin.json()) as { error: { code: string } }).error.code).toBe(
      'ORDER_IMMUTABLE',
    );

    // 4. ADMIN can cancel an unpaid WAITING_PAYMENT order via /api/v1/admin/orders/:id/cancel
    const unpaidWalkIn = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({
        table_code: 'TAKE_AWAY',
        customer_name: 'Admin Cancel Target',
        payment_method: 'CASH',
        items: [{ product_id: PROD_CAPPUCCINO_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(unpaidWalkIn.status).toBe(201);
    const unpaidOrder = (await unpaidWalkIn.json()) as OrderDto;
    createdOrderIds.push(unpaidOrder.id);

    const adminCancelRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${unpaidOrder.id}/cancel`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ cancel_reason: 'Admin voided duplicate unpaid order' }),
      },
    );
    expect(adminCancelRes.status).toBe(200);
    const adminCancelled = (await adminCancelRes.json()) as OrderDto;
    expect(adminCancelled.order_status).toBe('CANCELLED');
  });

  it('H-01: SSE /api/v1/cashier/orders/stream enforces CORS_ORIGINS allowlist and omits ACAO for untrusted origins', async () => {
    const allowedAbort = new AbortController();
    try {
      const allowedSse = await fetch(`${baseUrl}/api/v1/cashier/orders/stream`, {
        headers: {
          cookie: cashierCookie,
          origin: 'http://localhost:5173',
        },
        signal: allowedAbort.signal,
      });
      expect(allowedSse.status).toBe(200);
      expect(allowedSse.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
      expect(allowedSse.headers.get('access-control-allow-credentials')).toBe('true');
    } finally {
      allowedAbort.abort();
    }

    const untrustedAbort = new AbortController();
    try {
      const untrustedSse = await fetch(`${baseUrl}/api/v1/cashier/orders/stream`, {
        headers: {
          cookie: cashierCookie,
          origin: 'https://evil.starsglu.id',
        },
        signal: untrustedAbort.signal,
      });
      expect(untrustedSse.status).toBe(200);
      expect(untrustedSse.headers.get('access-control-allow-origin')).toBeNull();
      expect(untrustedSse.headers.get('access-control-allow-credentials')).toBeNull();
    } finally {
      untrustedAbort.abort();
    }
  });

  it('L-02: walk-in Idempotency-Key returns 200 on identical payload and 409 IDEMPOTENCY_KEY_REUSED on altered payload', async () => {
    const idempotencyKey = crypto.randomUUID();
    const walkInPayload = {
      table_code: 'COUNTER',
      customer_name: 'Walk-in Idem',
      payment_method: 'CASH' as const,
      items: [{ product_id: PROD_CAPPUCCINO_ID, option_ids: [], quantity: 1 }],
    };

    const res1 = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: cashierCookie,
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(walkInPayload),
    });
    expect(res1.status).toBe(201);
    const createdOrder = (await res1.json()) as OrderDto;
    createdOrderIds.push(createdOrder.id);

    const res2 = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: cashierCookie,
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(walkInPayload),
    });
    expect(res2.status).toBe(200);
    const replayedOrder = (await res2.json()) as OrderDto;
    expect(replayedOrder.id).toBe(createdOrder.id);

    const alteredRes = await fetch(`${baseUrl}/api/v1/cashier/orders/walk-in`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: cashierCookie,
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({ ...walkInPayload, customer_name: 'Different Name' }),
    });
    expect(alteredRes.status).toBe(409);
    expect(((await alteredRes.json()) as { error: { code: string } }).error.code).toBe(
      'IDEMPOTENCY_KEY_REUSED',
    );
  });
});
