import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  INVOICE_NUMBER_REGEX,
  SGC_CODE_REGEX,
  type CouponDto,
  type OrderAuditLogDto,
  type OrderDto,
  type SseOrderEvent,
  type StockValidationResponse,
} from '@starsglu/contracts';
import { buildApp } from '../../src/app.js';
import { createPgPool } from '../../src/infra/db.js';
import { runMigrations } from '../../src/infra/migrate.js';
import { createRedisClients } from '../../src/infra/redis.js';
import { seedDatabase } from '../../src/infra/seed.js';
import { loginStaffWithTotp, TEST_TOTP_SECRETS } from './authTestHelper.js';
import { generateInvoiceNumber, generateOrderCode } from '../../src/modules/orders/identifiers.js';
import { ORDERS_EVENTS_CHANNEL } from '../../src/modules/orders/orderEvents.js';
import { runUnpaidAutoCancelOnce } from '../../src/workers/unpaidAutoCancel.js';

describe('Coupons, Customer Ordering, Stock Check, /check-order & 30m Auto-Cancel (US-11)', () => {
  const pool = createPgPool();
  const redis = createRedisClients();
  const sseSubscriber = createRedisClients();
  const app = buildApp({ logger: false, pool, redis: redis.client });

  let baseUrl = '';
  let adminCookie = '';
  let cashierCookie = '';

  const createdOrderIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdCouponIds: string[] = [];
  const receivedEvents: SseOrderEvent[] = [];

  const CAT_COFFEE_ID = '11111111-1111-4111-8111-111111111101';
  const PROD_CAPPUCCINO_ID = '22222222-2222-4222-8222-222222222201'; // Rp 32.000
  const PROD_SIGNATURE_ID = '22222222-2222-4222-8222-222222222202'; // Rp 30.000
  const PROD_CROISSANT_ID = '22222222-2222-4222-8222-222222222205'; // Rp 24.000
  const PROD_SIGNATURE_SIZE_LARGE_OPT = '66666666-6666-4666-8666-000002000202'; // +Rp 6.000
  const PROD_SIGNATURE_TEMP_ICED_OPT = '66666666-6666-4666-8666-000002000102'; // +Rp 0
  const COUPON_FLASH10_ID = '33333333-3333-4333-8333-333333333302';
  const COUPON_PASTRYCOMBO_ID = '33333333-3333-4333-8333-333333333303';

  beforeAll(async () => {
    await runMigrations(pool);
    await seedDatabase(pool);

    // Ensure clean starting state for FLASH10 and rate limit keys
    await pool.query(`UPDATE coupons SET used_count = 0 WHERE id IN ($1, $2)`, [
      COUPON_FLASH10_ID,
      COUPON_PASTRYCOMBO_ID,
    ]);
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1', 'ratelimit:lookup-fail:127.0.0.1');
    await redis.client.del('lock:unpaid-auto-cancel');

    await sseSubscriber.subscriber.subscribe(ORDERS_EVENTS_CHANNEL);
    sseSubscriber.subscriber.on('message', (_channel, message) => {
      try {
        receivedEvents.push(JSON.parse(message) as SseOrderEvent);
      } catch {
        // Ignore malformed
      }
    });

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
    if (createdOrderIds.length > 0) {
      await pool.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (createdProductIds.length > 0) {
      await pool.query(`DELETE FROM products WHERE id = ANY($1::uuid[])`, [createdProductIds]);
    }
    if (createdCouponIds.length > 0) {
      await pool.query(`DELETE FROM coupons WHERE id = ANY($1::uuid[])`, [createdCouponIds]);
    }
    await pool.query(`UPDATE coupons SET used_count = 0 WHERE id IN ($1, $2)`, [
      COUPON_FLASH10_ID,
      COUPON_PASTRYCOMBO_ID,
    ]);
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1', 'ratelimit:lookup-fail:127.0.0.1');
    await redis.client.del('lock:unpaid-auto-cancel');
    await app.close();
    await sseSubscriber.close();
    await redis.close();
    await pool.end();
  });

  it('generates unambiguous 6-char SGC-XXXXXX and WIB INV-YYYYMMDD-XXXXXX identifiers', () => {
    for (let i = 0; i < 20; i += 1) {
      const code = generateOrderCode();
      expect(code).toMatch(/^SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
      expect(SGC_CODE_REGEX.test(code)).toBe(true);
    }
    // 2026-12-06T17:30:00Z === 2026-12-07T00:30:00+07:00 WIB
    const inv = generateInvoiceNumber(new Date('2026-12-06T17:30:00Z'));
    expect(inv.startsWith('INV-20261207-')).toBe(true);
    expect(INVOICE_NUMBER_REGEX.test(inv)).toBe(true);
  });

  it('POST /api/v1/cart/validate-stock returns 200 when available and 409 ITEM_SOLD_OUT when product or option is sold out', async () => {
    // Create an isolated test product so parallel catalog.test.ts never interferes
    const createProdRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        category_id: CAT_COFFEE_ID,
        name: `Stock Check Mocha ${Date.now()}`,
        description: 'Isolated stock check item',
        price_idr: 30_000,
        is_available: true,
        option_groups: [
          {
            name: 'Topping',
            selection_type: 'MULTIPLE',
            is_required: false,
            display_order: 1,
            options: [
              { name: 'Whipped Cream', price_delta_idr: 4_000, is_available: true, display_order: 1 },
            ],
          },
        ],
      }),
    });
    expect(createProdRes.status).toBe(201);
    const prod = (await createProdRes.json()) as {
      id: string;
      name: string;
      option_groups: Array<{ options: Array<{ id: string }> }>;
    };
    createdProductIds.push(prod.id);
    const optId = prod.option_groups[0]!.options[0]!.id;

    // 1. Available -> 200 { valid: true }
    const okRes = await fetch(`${baseUrl}/api/v1/cart/validate-stock`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: [{ product_id: prod.id, option_ids: [optId] }],
      }),
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as StockValidationResponse;
    expect(okBody.valid).toBe(true);
    expect(okBody.unavailable_items).toEqual([]);

    // 2. Option unavailable -> 409 ITEM_SOLD_OUT
    await pool.query(`UPDATE product_options SET is_available = FALSE WHERE id = $1`, [optId]);
    const optFailRes = await fetch(`${baseUrl}/api/v1/cart/validate-stock`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: [{ product_id: prod.id, option_ids: [optId] }],
      }),
    });
    expect(optFailRes.status).toBe(409);
    const optFailErr = (await optFailRes.json()) as {
      error: { code: string; details?: { unavailable_items?: Array<{ product_id: string }> } };
    };
    expect(optFailErr.error.code).toBe('ITEM_SOLD_OUT');
    expect(optFailErr.error.details?.unavailable_items?.[0]?.product_id).toBe(prod.id);

    // 3. Product sold out via cashier toggle -> 409 ITEM_SOLD_OUT
    await pool.query(`UPDATE product_options SET is_available = TRUE WHERE id = $1`, [optId]);
    const toggleRes = await fetch(`${baseUrl}/api/v1/cashier/products/${prod.id}/availability`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({ is_available: false }),
    });
    expect(toggleRes.status).toBe(200);

    const soldOutRes = await fetch(`${baseUrl}/api/v1/cart/validate-stock`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: [
          { product_id: PROD_SIGNATURE_ID, option_ids: [] },
          { product_id: prod.id, option_ids: [] },
        ],
      }),
    });
    expect(soldOutRes.status).toBe(409);
    const soldOutBody = (await soldOutRes.json()) as {
      error: { code: string; details: { unavailable_items: Array<{ product_id: string; product_name: string }> } };
    };
    expect(soldOutBody.error.code).toBe('ITEM_SOLD_OUT');
    expect(soldOutBody.error.details.unavailable_items).toHaveLength(1);
    expect(soldOutBody.error.details.unavailable_items[0]?.product_id).toBe(prod.id);
    expect(soldOutBody.error.details.unavailable_items[0]?.product_name).toBe(prod.name);
  });

  it('supports Admin Coupon CRUD and GET /api/v1/coupons/active filtering', async () => {
    const code = `TEST${Date.now().toString().slice(-6)}`;
    // Cashier blocked on admin coupons
    const cashierBlocked = await fetch(`${baseUrl}/api/v1/admin/coupons`, {
      headers: { cookie: cashierCookie },
    });
    expect(cashierBlocked.status).toBe(403);

    const createRes = await fetch(`${baseUrl}/api/v1/admin/coupons`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        code,
        discount_type: 'PERCENT',
        discount_value: 15,
        min_subtotal_idr: 20_000,
        max_discount_idr: 15_000,
        max_uses: 10,
        starts_at: '2026-01-01T00:00:00Z',
        expires_at: '2027-12-31T23:59:59Z',
        is_active: true,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as CouponDto;
    createdCouponIds.push(created.id);
    expect(created.code).toBe(code);

    const activeRes = await fetch(`${baseUrl}/api/v1/coupons/active`);
    expect(activeRes.status).toBe(200);
    const activeList = (await activeRes.json()) as CouponDto[];
    expect(activeList.some((c) => c.id === created.id)).toBe(true);

    // Deactivate coupon -> hidden from active list
    const patchRes = await fetch(`${baseUrl}/api/v1/admin/coupons/${created.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ is_active: false }),
    });
    expect(patchRes.status).toBe(200);

    const activeRes2 = await fetch(`${baseUrl}/api/v1/coupons/active`);
    const activeList2 = (await activeRes2.json()) as CouponDto[];
    expect(activeList2.some((c) => c.id === created.id)).toBe(false);
  });

  it('POST /api/v1/orders computes integer IDR + 11% tax from PG, honors Idempotency-Key, and emits SSE ORDER_CREATED', async () => {
    const idempotencyKey = crypto.randomUUID();
    const eventsBefore = receivedEvents.length;

    // 2x StarsGlu Signature Latte (30.000) + Large (+6.000) + Iced (+0) = 2 * 36.000 = 72.000
    // STARS20 (20% off, min 50.000) -> discount 14.400 -> discounted 57.600 + service 2.000 = taxable 59.600 -> tax 11% = 6.556 -> total 66.156
    const payload = {
      table_code: 't04',
      customer_name: 'Budi',
      payment_method: 'CASH',
      coupon_code: 'STARS20',
      items: [
        {
          product_id: PROD_SIGNATURE_ID,
          option_ids: [PROD_SIGNATURE_TEMP_ICED_OPT, PROD_SIGNATURE_SIZE_LARGE_OPT],
          quantity: 2,
          optional_request: 'Less ice please',
        },
      ],
    };

    const res1 = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(payload),
    });
    expect(res1.status).toBe(201);
    const order1 = (await res1.json()) as OrderDto;
    createdOrderIds.push(order1.id);

    expect(order1.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(order1.slip_code).toMatch(/^SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
    expect(order1.receipt_lookup_code).toBe(order1.slip_code);
    expect(order1.order_status).toBe('WAITING_PAYMENT');
    expect(order1.payment_status).toBe('UNPAID');
    expect(order1.table_code).toBe('T04');
    expect(order1.subtotal_idr).toBe(72_000);
    expect(order1.discount_idr).toBe(14_400);
    expect(order1.service_charge_idr).toBe(2_000);
    expect(order1.taxable_idr).toBe(59_600);
    expect(order1.tax_idr).toBe(6_556);
    expect(order1.pre_rounding_total_idr).toBe(66_156);
    expect(order1.rounding_adjustment_idr).toBe(0);
    expect(order1.final_total_idr).toBe(66_156);
    expect(order1.items).toHaveLength(1);
    expect(order1.items[0]?.unit_total_idr).toBe(36_000);
    expect(order1.items[0]?.optional_request).toBe('Less ice please');

    const expiresDiffMs = Date.parse(order1.expires_at) - Date.parse(order1.created_at);
    expect(expiresDiffMs).toBe(30 * 60_000);

    // Retry with same Idempotency-Key returns same order without duplicating
    const res2 = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(payload),
    });
    expect(res2.status).toBe(200);
    const order2 = (await res2.json()) as OrderDto;
    expect(order2.id).toBe(order1.id);
    expect(order2.slip_code).toBe(order1.slip_code);

    // Verify SSE event published to Redis Pub/Sub
    await new Promise((r) => setTimeout(r, 100));
    const newEvents = receivedEvents.slice(eventsBefore);
    expect(newEvents.some((e) => e.type === 'ORDER_CREATED' && e.order_id === order1.id)).toBe(true);

    // Clean up order and restore STARS20 used_count so later tests start fresh
    await pool.query(`DELETE FROM orders WHERE id = $1`, [order1.id]);
    await pool.query(
      `UPDATE coupons SET used_count = GREATEST(0, used_count - 1) WHERE code = 'STARS20'`,
    );
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1');
  });

  it('enforces structured Coupon T&C combo rules (PASTRYCOMBO) on POST /api/v1/orders', async () => {
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1');

    // Missing Pastries category -> 400 COUPON_CONDITIONS_NOT_MET
    const failRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        table_code: 'T02',
        customer_name: 'Combo Fail Guest',
        payment_method: 'QR',
        coupon_code: 'PASTRYCOMBO',
        items: [{ product_id: PROD_CAPPUCCINO_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(failRes.status).toBe(400);
    const failErr = (await failRes.json()) as {
      error: { code: string; details?: { unmet_conditions?: Array<{ target_label: string }> } };
    };
    expect(failErr.error.code).toBe('COUPON_CONDITIONS_NOT_MET');
    expect(failErr.error.details?.unmet_conditions?.[0]?.target_label).toBe('Pastries');

    // Qualifying combo: 1x Cappuccino Latte (32.000) + 1x Butter Croissant (24.000) = 56.000
    // 15% off = 8.400 -> discounted 47.600 + 2.000 service = 49.600 -> 11% tax = 5.456 -> total 55.056
    const okRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        table_code: 'T02',
        customer_name: 'Combo Pass Guest',
        payment_method: 'QR',
        coupon_code: 'PASTRYCOMBO',
        items: [
          { product_id: PROD_CAPPUCCINO_ID, option_ids: [], quantity: 1 },
          { product_id: PROD_CROISSANT_ID, option_ids: [], quantity: 1 },
        ],
      }),
    });
    expect(okRes.status).toBe(201);
    const okOrder = (await okRes.json()) as OrderDto;
    expect(okOrder.subtotal_idr).toBe(56_000);
    expect(okOrder.discount_idr).toBe(8_400);
    expect(okOrder.service_charge_idr).toBe(2_000);
    expect(okOrder.taxable_idr).toBe(49_600);
    expect(okOrder.tax_idr).toBe(5_456);
    expect(okOrder.pre_rounding_total_idr).toBe(55_056);
    expect(okOrder.unique_payment_code_idr).toBeGreaterThanOrEqual(1);
    expect(okOrder.unique_payment_code_idr).toBeLessThanOrEqual(199);
    expect(okOrder.total_payable_idr).toBe(55_056 + okOrder.unique_payment_code_idr);
    expect(okOrder.final_total_idr).toBe(55_056 + okOrder.unique_payment_code_idr);

    await pool.query(`DELETE FROM orders WHERE id = $1`, [okOrder.id]);
    await pool.query(`UPDATE coupons SET used_count = 0 WHERE id = $1`, [COUPON_PASTRYCOMBO_ID]);
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1');
  });

  it('enforces atomic coupon quota under concurrency (1x 201, 1x 409 COUPON_QUOTA_EXHAUSTED) and 2 active unpaid cap (429)', async () => {
    await pool.query(`UPDATE coupons SET used_count = 0 WHERE id IN ($1, $2)`, [
      COUPON_FLASH10_ID,
      COUPON_PASTRYCOMBO_ID,
    ]);
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1');

    const makePayload = (name: string) => ({
      table_code: 'T05',
      customer_name: name,
      payment_method: 'QR',
      coupon_code: 'FLASH10',
      items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
    });

    const [respA, respB] = await Promise.all([
      fetch(`${baseUrl}/api/v1/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(makePayload('WinnerOrLoserA')),
      }),
      fetch(`${baseUrl}/api/v1/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(makePayload('WinnerOrLoserB')),
      }),
    ]);

    const statuses = [respA.status, respB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const winnerRes = respA.status === 201 ? respA : respB;
    const loserRes = respA.status === 409 ? respA : respB;
    const winnerOrder = (await winnerRes.json()) as OrderDto;
    createdOrderIds.push(winnerOrder.id);

    const loserErr = (await loserRes.json()) as { error: { code: string } };
    expect(loserErr.error.code).toBe('COUPON_QUOTA_EXHAUSTED');

    // Create 2nd active WAITING_PAYMENT order (without coupon) -> 201
    const secondRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        table_code: 'T06',
        customer_name: 'SecondActive',
        payment_method: 'CASH',
        items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(secondRes.status).toBe(201);
    const secondOrder = (await secondRes.json()) as OrderDto;
    createdOrderIds.push(secondOrder.id);

    // 3rd active WAITING_PAYMENT order from same IP/session -> 429 TOO_MANY_ACTIVE_UNPAID_ORDERS
    const thirdRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        table_code: 'T07',
        customer_name: 'ThirdBlocked',
        payment_method: 'CASH',
        items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(thirdRes.status).toBe(429);
    const thirdErr = (await thirdRes.json()) as { error: { code: string } };
    expect(thirdErr.error.code).toBe('TOO_MANY_ACTIVE_UNPAID_ORDERS');
  });

  it('/check-order returns 200 across WAITING_PAYMENT/PAID+/CANCELLED, uniform 404 ORDER_NOT_FOUND for unknown/invalid, and 429 on 16th failed lookup', async () => {
    await redis.client.del('ratelimit:lookup-fail:127.0.0.1');

    // Verify immediate lookup for WAITING_PAYMENT order created via checkout
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1');
    const unpaidRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        table_code: 'T09',
        customer_name: 'UnpaidLookupGuest',
        payment_method: 'CASH',
        items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(unpaidRes.status).toBe(201);
    const unpaidOrder = (await unpaidRes.json()) as OrderDto;
    createdOrderIds.push(unpaidOrder.id);

    const unpaidLookup = await fetch(
      `${baseUrl}/api/v1/orders/lookup/${unpaidOrder.slip_code.toLowerCase()}`,
    );
    expect(unpaidLookup.status).toBe(200);
    const unpaidFound = (await unpaidLookup.json()) as OrderDto;
    expect(unpaidFound.id).toBe(unpaidOrder.id);
    expect(unpaidFound.order_status).toBe('WAITING_PAYMENT');

    // Seed a PAID order directly to verify lookup succeeds for PAID+
    const paidOrderId = crypto.randomUUID();
    createdOrderIds.push(paidOrderId);
    const sgcCode = generateOrderCode();

    await pool.query(
      `INSERT INTO orders (
         id, slip_code, receipt_lookup_code, source, table_code, customer_name,
         order_status, payment_status, payment_method,
         subtotal_idr, discount_idr, taxable_idr, tax_idr, pre_rounding_total_idr,
         rounding_adjustment_idr, final_total_idr, expires_at, paid_at
       ) VALUES (
         $1, $2, $2, 'CUSTOMER_QR', 'T09', 'LookupCustomer',
         'IN_PROGRESS', 'PAID', 'QR',
         30000, 0, 30000, 3300, 33300,
         0, 33300, NOW() + INTERVAL '30 minutes', NOW()
       )`,
      [paidOrderId, sgcCode],
    );
    await pool.query(
      `INSERT INTO order_items (
         order_id, product_id, category_name_snapshot, product_name_snapshot,
         unit_base_price_idr, options_snapshot_json, unit_total_idr, quantity, line_subtotal_idr
       ) VALUES ($1, $2, 'Coffee', 'StarsGlu Signature Latte', 30000, '[]'::jsonb, 30000, 1, 30000)`,
      [paidOrderId, PROD_SIGNATURE_ID],
    );

    const foundRes = await fetch(`${baseUrl}/api/v1/orders/lookup/${sgcCode.toLowerCase()}`);
    expect(foundRes.status).toBe(200);
    const foundOrder = (await foundRes.json()) as OrderDto;
    expect(foundOrder.id).toBe(paidOrderId);
    expect(foundOrder.receipt_lookup_code).toBe(sgcCode);
    expect(foundOrder.order_status).toBe('IN_PROGRESS');

    // 15 failed lookups return uniform 404 ORDER_NOT_FOUND
    for (let i = 1; i <= 15; i += 1) {
      const code = i % 2 === 0 ? 'INVALID' : 'SGC-ZZZZZZ';
      const missRes = await fetch(`${baseUrl}/api/v1/orders/lookup/${code}`);
      expect(missRes.status).toBe(404);
      const missErr = (await missRes.json()) as { error: { code: string } };
      expect(missErr.error.code).toBe('ORDER_NOT_FOUND');
    }

    // 16th failed lookup within 10 minutes returns 429
    const rateLimitedRes = await fetch(`${baseUrl}/api/v1/orders/lookup/SGC-ZZZZZZ`);
    expect(rateLimitedRes.status).toBe(429);
    const rateErr = (await rateLimitedRes.json()) as { error: { code: string } };
    expect(rateErr.error.code).toBe('RATE_LIMITED');
  });

  it('30-min auto-cancel worker acquires Redis lock once across concurrent pods, cancels expired order, restores coupon quota, and emits SSE', async () => {
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1', 'lock:unpaid-auto-cancel');
    await pool.query(`UPDATE coupons SET used_count = 0 WHERE id IN ($1, $2)`, [
      COUPON_FLASH10_ID,
      COUPON_PASTRYCOMBO_ID,
    ]);

    // Cancel any existing expired or test WAITING_PAYMENT orders first so pod count is isolated
    await pool.query(
      `UPDATE orders SET order_status = 'CANCELLED', cancel_reason = 'TEST_CLEANUP'
       WHERE order_status = 'WAITING_PAYMENT' AND (id = ANY($1::uuid[]) OR expires_at <= NOW())`,
      [createdOrderIds],
    );

    const createRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        table_code: 'T10',
        customer_name: 'ExpiredGuest',
        payment_method: 'CASH',
        coupon_code: 'FLASH10',
        items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(createRes.status).toBe(201);
    const expiredOrder = (await createRes.json()) as OrderDto;
    createdOrderIds.push(expiredOrder.id);

    // Confirm coupon used_count is now 1
    const beforeCoupon = await pool.query<{ used_count: number }>(
      `SELECT used_count FROM coupons WHERE id = $1`,
      [COUPON_FLASH10_ID],
    );
    expect(beforeCoupon.rows[0]?.used_count).toBe(1);

    // Backdate expires_at past NOW()
    await pool.query(`UPDATE orders SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [
      expiredOrder.id,
    ]);

    const eventsBefore = receivedEvents.length;
    const [countA, countB] = await Promise.all([
      runUnpaidAutoCancelOnce(pool, redis.client, 'pod-a'),
      runUnpaidAutoCancelOnce(pool, redis.client, 'pod-b'),
    ]);

    // Exactly one pod processes the expired order
    expect(countA + countB).toBe(1);
    expect([countA, countB].sort()).toEqual([0, 1]);

    // Order is CANCELLED with AUTO_CANCELLED_UNPAID_30M
    const orderRow = await pool.query<{ order_status: string; cancel_reason: string | null }>(
      `SELECT order_status, cancel_reason FROM orders WHERE id = $1`,
      [expiredOrder.id],
    );
    expect(orderRow.rows[0]?.order_status).toBe('CANCELLED');
    expect(orderRow.rows[0]?.cancel_reason).toBe('AUTO_CANCELLED_UNPAID_30M');

    // Coupon used_count restored cleanly to 0 (never < 0)
    const afterCoupon = await pool.query<{ used_count: number }>(
      `SELECT used_count FROM coupons WHERE id = $1`,
      [COUPON_FLASH10_ID],
    );
    expect(afterCoupon.rows[0]?.used_count).toBe(0);

    // Exactly 1 SYSTEM audit log written for AUTO_CANCELLED_UNPAID_30M
    const auditRows = await pool.query<OrderAuditLogDto>(
      `SELECT id, order_id, actor_type, actor_user_id, actor_role, action, before_snapshot_json, after_snapshot_json, metadata_json, created_at
       FROM order_audit_logs
       WHERE order_id = $1 AND action = 'AUTO_CANCELLED_UNPAID_30M'`,
      [expiredOrder.id],
    );
    expect(auditRows.rows).toHaveLength(1);
    expect(auditRows.rows[0]?.actor_type).toBe('SYSTEM');

    // SSE ORDER_AUTO_CANCELLED event emitted
    await new Promise((r) => setTimeout(r, 100));
    const cancelEvents = receivedEvents
      .slice(eventsBefore)
      .filter((e) => e.type === 'ORDER_AUTO_CANCELLED' && e.order_id === expiredOrder.id);
    expect(cancelEvents).toHaveLength(1);
  });

  it('GET /api/v1/coupons/active includes active quota-exhausted coupons for Unavailable Coupons UI display (Item #16)', async () => {
    const code = `FULL${Date.now().toString().slice(-5)}`;
    const createRes = await fetch(`${baseUrl}/api/v1/admin/coupons`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        code,
        discount_type: 'FIXED',
        discount_value: 5_000,
        min_subtotal_idr: 0,
        max_discount_idr: null,
        max_uses: 1,
        starts_at: '2026-01-01T00:00:00Z',
        expires_at: '2027-12-31T23:59:59Z',
        is_active: true,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as CouponDto;
    createdCouponIds.push(created.id);

    await pool.query(`UPDATE coupons SET used_count = 1 WHERE id = $1`, [created.id]);

    const activeRes = await fetch(`${baseUrl}/api/v1/coupons/active`);
    expect(activeRes.status).toBe(200);
    const activeList = (await activeRes.json()) as CouponDto[];
    const match = activeList.find((c) => c.id === created.id);
    expect(match).toBeDefined();
    expect(match?.used_count).toBe(1);
    expect(match?.max_uses).toBe(1);
  });

  it('allocates distinct daily 1..199 QRIS unique codes per WIB day, keeps CASH at 0, and frees codes on cancellation (Batch 2.5L #2)', async () => {
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1');

    const resA = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        table_code: 'T01',
        customer_name: 'QRIS Code A',
        payment_method: 'QR',
        items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(resA.status).toBe(201);
    const orderA = (await resA.json()) as OrderDto;
    createdOrderIds.push(orderA.id);

    const resB = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        table_code: 'T02',
        customer_name: 'QRIS Code B',
        payment_method: 'QR',
        items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(resB.status).toBe(201);
    const orderB = (await resB.json()) as OrderDto;
    createdOrderIds.push(orderB.id);

    expect(orderA.unique_payment_code_idr).toBeGreaterThanOrEqual(1);
    expect(orderA.unique_payment_code_idr).toBeLessThanOrEqual(199);
    expect(orderB.unique_payment_code_idr).toBeGreaterThanOrEqual(1);
    expect(orderB.unique_payment_code_idr).toBeLessThanOrEqual(199);
    expect(orderA.unique_payment_code_idr).not.toBe(orderB.unique_payment_code_idr);
    expect(orderA.qris_wib_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(orderA.final_total_idr).toBe(orderA.pre_rounding_total_idr + orderA.unique_payment_code_idr);

    // Partial unique index prevents duplicate active QR code on the same WIB date
    await expect(
      pool.query(
        `INSERT INTO orders (
           id, slip_code, receipt_lookup_code, source, table_code, customer_name,
           order_status, payment_status, payment_method,
           subtotal_idr, discount_idr, service_charge_idr, taxable_idr, tax_idr, pre_rounding_total_idr,
           rounding_adjustment_idr, unique_payment_code_idr, qris_wib_date, final_total_idr, expires_at
         ) VALUES (
           $1, $2, $2, 'CUSTOMER_QR', 'T03', 'Duplicate Test',
           'WAITING_PAYMENT', 'UNPAID', 'QR',
           30000, 0, 2000, 32000, 3520, 35520,
           0, $3, $4::date, $5, NOW() + INTERVAL '30 minutes'
         )`,
        [
          crypto.randomUUID(),
          generateOrderCode(),
          orderA.unique_payment_code_idr,
          orderA.qris_wib_date,
          35_520 + orderA.unique_payment_code_idr,
        ],
      ),
    ).rejects.toThrow();

    // Cancelling orderA frees up its unique code for reuse on the same WIB date
    const cancelRes = await fetch(`${baseUrl}/api/v1/cashier/orders/${orderA.id}/status`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({ order_status: 'CANCELLED', cancel_reason: 'Release QR code test' }),
    });
    expect(cancelRes.status).toBe(200);

    const reusedId = crypto.randomUUID();
    createdOrderIds.push(reusedId);
    await pool.query(
      `INSERT INTO orders (
         id, slip_code, receipt_lookup_code, source, table_code, customer_name,
         order_status, payment_status, payment_method,
         subtotal_idr, discount_idr, service_charge_idr, taxable_idr, tax_idr, pre_rounding_total_idr,
         rounding_adjustment_idr, unique_payment_code_idr, qris_wib_date, final_total_idr, expires_at
       ) VALUES (
         $1, $2, $2, 'CUSTOMER_QR', 'T03', 'Reused Code Guest',
         'WAITING_PAYMENT', 'UNPAID', 'QR',
         30000, 0, 2000, 32000, 3520, 35520,
         0, $3, $4::date, $5, NOW() + INTERVAL '30 minutes'
       )`,
      [
        reusedId,
        generateOrderCode(),
        orderA.unique_payment_code_idr,
        orderA.qris_wib_date,
        35_520 + orderA.unique_payment_code_idr,
      ],
    );

    // Same code on a different WIB date (yesterday) is allowed (daily reset)
    const prevDayId = crypto.randomUUID();
    createdOrderIds.push(prevDayId);
    await pool.query(
      `INSERT INTO orders (
         id, slip_code, receipt_lookup_code, source, table_code, customer_name,
         order_status, payment_status, payment_method,
         subtotal_idr, discount_idr, service_charge_idr, taxable_idr, tax_idr, pre_rounding_total_idr,
         rounding_adjustment_idr, unique_payment_code_idr, qris_wib_date, final_total_idr, expires_at
       ) VALUES (
         $1, $2, $2, 'CUSTOMER_QR', 'T04', 'Yesterday Code Guest',
         'COMPLETED', 'PAID', 'QR',
         30000, 0, 2000, 32000, 3520, 35520,
         0, $3, ($4::date - INTERVAL '1 day')::date, $5, NOW()
       )`,
      [
        prevDayId,
        generateOrderCode(),
        orderB.unique_payment_code_idr,
        orderB.qris_wib_date,
        35_520 + orderB.unique_payment_code_idr,
      ],
    );

    // CASH order receives unique_payment_code_idr = 0
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1');
    const cashRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        table_code: 'T05',
        customer_name: 'Cash Zero Code',
        payment_method: 'CASH',
        items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
      }),
    });
    expect(cashRes.status).toBe(201);
    const cashOrder = (await cashRes.json()) as OrderDto;
    createdOrderIds.push(cashOrder.id);
    expect(cashOrder.unique_payment_code_idr).toBe(0);
    expect(cashOrder.qris_wib_date).toBeNull();
    expect(cashOrder.final_total_idr).toBe(cashOrder.pre_rounding_total_idr);
  });

  it('M-04: serializes concurrent burst submissions per actor at MAX_ACTIVE_UNPAID_PER_ACTOR = 2', async () => {
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1');

    const burstPayload = (idx: number) =>
      JSON.stringify({
        table_code: 'T03',
        customer_name: `Burst Guest ${idx}`,
        payment_method: 'QR',
        items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
      });

    const responses = await Promise.all(
      [1, 2, 3, 4, 5].map((idx) =>
        fetch(`${baseUrl}/api/v1/orders`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: burstPayload(idx),
        }),
      ),
    );

    const created: OrderDto[] = [];
    const rejected: Array<{ error: { code: string } }> = [];

    for (const res of responses) {
      if (res.status === 201) {
        const order = (await res.json()) as OrderDto;
        created.push(order);
        createdOrderIds.push(order.id);
      } else {
        expect(res.status).toBe(429);
        rejected.push((await res.json()) as { error: { code: string } });
      }
    }

    expect(created).toHaveLength(2);
    expect(rejected).toHaveLength(3);
    for (const err of rejected) {
      expect(err.error.code).toBe('TOO_MANY_ACTIVE_UNPAID_ORDERS');
    }

    await pool.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [
      created.map((o) => o.id),
    ]);
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1');
  });

  it('L-02: Idempotency-Key returns 200 on identical payload and 409 IDEMPOTENCY_KEY_REUSED on altered payload', async () => {
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1');
    const idempotencyKey = crypto.randomUUID();
    const basePayload = {
      table_code: 'T02',
      customer_name: 'Idem Customer',
      payment_method: 'CASH' as const,
      items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 1 }],
    };

    const createRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(basePayload),
    });
    expect(createRes.status).toBe(201);
    const createdOrder = (await createRes.json()) as OrderDto;
    createdOrderIds.push(createdOrder.id);

    const replayRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(basePayload),
    });
    expect(replayRes.status).toBe(200);
    const replayedOrder = (await replayRes.json()) as OrderDto;
    expect(replayedOrder.id).toBe(createdOrder.id);

    const alteredRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({
        ...basePayload,
        items: [{ product_id: PROD_SIGNATURE_ID, option_ids: [], quantity: 2 }],
      }),
    });
    expect(alteredRes.status).toBe(409);
    const alteredErr = (await alteredRes.json()) as { error: { code: string } };
    expect(alteredErr.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    await pool.query(`DELETE FROM orders WHERE id = $1`, [createdOrder.id]);
    await redis.client.del('ratelimit:unpaid-ip:127.0.0.1');
  });
});
