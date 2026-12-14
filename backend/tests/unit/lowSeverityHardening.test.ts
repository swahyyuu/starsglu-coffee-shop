import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import argon2 from 'argon2';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { SalesSummaryResponse } from '@starsglu/contracts';
import { AppError } from '../../src/infra/errors.js';
import { likeContains } from '../../src/infra/auditFilters.js';
import { loginStaff } from '../../src/modules/auth/auth.service.js';
import { validateProductImageUrl } from '../../src/modules/catalog/catalog.service.js';
import {
  computeOrderIdempotencyHash,
  GLOBAL_LOOKUP_FAIL_ALERT_THRESHOLD,
  GLOBAL_LOOKUP_FAIL_KEY,
  lookupOrderByCode,
} from '../../src/modules/orders/orders.service.js';
import {
  generateSalesReportXlsx,
  sanitizeSpreadsheetCell,
} from '../../src/modules/sales/salesExcel.js';

test('L-02: computeOrderIdempotencyHash is canonical across option order and scoped by actor', () => {
  const optA = '66666666-6666-4666-8666-000002000102';
  const optB = '66666666-6666-4666-8666-000002000202';
  const prodId = '22222222-2222-4222-8222-222222222202';

  const hash1 = computeOrderIdempotencyHash('guest:sess-1', {
    table_code: 'T01',
    customer_name: 'Alice',
    payment_method: 'QR',
    coupon_code: null,
    items: [{ product_id: prodId, option_ids: [optA, optB], quantity: 2, optional_request: null }],
  });
  const hash2 = computeOrderIdempotencyHash('guest:sess-1', {
    table_code: 'T01',
    customer_name: 'Alice',
    payment_method: 'QR',
    items: [{ product_id: prodId, option_ids: [optB, optA], quantity: 2 }],
  });
  const hashDifferentActor = computeOrderIdempotencyHash('guest:sess-2', {
    table_code: 'T01',
    customer_name: 'Alice',
    payment_method: 'QR',
    items: [{ product_id: prodId, option_ids: [optA, optB], quantity: 2 }],
  });

  assert.equal(hash1, hash2);
  assert.match(hash1, /^[0-9a-f]{64}$/);
  assert.notEqual(hash1, hashDifferentActor);
});

test('L-03: likeContains escapes backslash, percent, and underscore characters', () => {
  assert.equal(likeContains('100%_test\\ok'), '%100\\%\\_test\\\\ok%');
  assert.equal(likeContains('%'), '%\\%%');
  assert.equal(likeContains('_'), '%\\_%');
});

test('L-04: lookupOrderByCode tracks global 404 failures and logs structured warning at threshold', async () => {
  const counters = new Map<string, number>([[GLOBAL_LOOKUP_FAIL_KEY, GLOBAL_LOOKUP_FAIL_ALERT_THRESHOLD - 1]]);
  const expiries: Array<{ key: string; ttl: number }> = [];
  const warnings: Array<{ obj: unknown; msg?: string }> = [];

  const mockRedis = {
    get: async (key: string) => (counters.has(key) ? String(counters.get(key)) : null),
    incr: async (key: string) => {
      const next = (counters.get(key) ?? 0) + 1;
      counters.set(key, next);
      return next;
    },
    expire: async (key: string, ttl: number) => {
      expiries.push({ key, ttl });
      return 1;
    },
  } as unknown as Redis;

  const mockPool = {
    query: async () => ({ rows: [], rowCount: 0 }),
  } as unknown as Pool;

  await assert.rejects(
    () =>
      lookupOrderByCode(mockPool, mockRedis, 'SGC-234567', '203.0.113.99', {
        warn(obj: unknown, msg?: string) {
          warnings.push({ obj, msg });
        },
      }),
    (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'ORDER_NOT_FOUND',
  );

  assert.equal(counters.get(GLOBAL_LOOKUP_FAIL_KEY), GLOBAL_LOOKUP_FAIL_ALERT_THRESHOLD);
  assert.equal(expiries.some((e) => e.key === 'ratelimit:lookup-fail:203.0.113.99' && e.ttl === 600), true);
  assert.equal(warnings.length, 1);
  assert.deepEqual(warnings[0]?.obj, {
    event: 'ORDER_LOOKUP_FAILURE_SPIKE',
    global_failures_10m: GLOBAL_LOOKUP_FAIL_ALERT_THRESHOLD,
    threshold: GLOBAL_LOOKUP_FAIL_ALERT_THRESHOLD,
    client_ip: '203.0.113.99',
  });
});

test('L-05: loginStaff executes dummy Argon2id verification on unknown username', async (t) => {
  const verifySpy = mock.method(argon2, 'verify');
  t.after(() => {
    verifySpy.mock.restore();
  });

  const mockPool = {
    query: async () => ({ rows: [], rowCount: 0 }),
  } as unknown as Pool;

  const mockRedis = {
    get: async () => null,
    incr: async () => 1,
    expire: async () => 1,
  } as unknown as Redis;

  await assert.rejects(
    () =>
      loginStaff(mockPool, mockRedis, {
        username: 'nonexistent_staff_account',
        password: 'SomePassword#2026',
        ip: '198.51.100.42',
      }),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 401 && err.code === 'INVALID_CREDENTIALS',
  );

  assert.equal(verifySpy.mock.callCount(), 1);
});

test('L-06: validateProductImageUrl enforces /images/ or http(s) allowlist and rejects dangerous schemes', () => {
  assert.equal(validateProductImageUrl(undefined), undefined);
  assert.equal(validateProductImageUrl(null), null);
  assert.equal(validateProductImageUrl('   '), null);
  assert.equal(validateProductImageUrl('/images/signature-latte.svg'), '/images/signature-latte.svg');
  assert.equal(
    validateProductImageUrl('https://cdn.starsglu.id/products/latte.webp'),
    'https://cdn.starsglu.id/products/latte.webp',
  );
  assert.equal(
    validateProductImageUrl('http://127.0.0.1:9000/starsglu-media/products/a.png'),
    'http://127.0.0.1:9000/starsglu-media/products/a.png',
  );

  for (const dangerous of [
    'javascript:alert(1)',
    'data:image/svg+xml,<svg/>',
    'vbscript:msgbox(1)',
    '//evil.example.com/img.png',
    '/admin/staff',
    'not-a-url',
  ]) {
    assert.throws(
      () => validateProductImageUrl(dangerous),
      (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'VALIDATION_ERROR',
    );
  }
});

test('L-06: sanitizeSpreadsheetCell escapes formula triggers and XLSX export handles them cleanly', async () => {
  assert.equal(sanitizeSpreadsheetCell('=CMD()'), "'=CMD()");
  assert.equal(sanitizeSpreadsheetCell('+1+1'), "'+1+1");
  assert.equal(sanitizeSpreadsheetCell('-2+3'), "'-2+3");
  assert.equal(sanitizeSpreadsheetCell('@SUM(1,2)'), "'@SUM(1,2)");
  assert.equal(sanitizeSpreadsheetCell('\tpayload'), "'\tpayload");
  assert.equal(sanitizeSpreadsheetCell('\rpayload'), "'\rpayload");
  assert.equal(sanitizeSpreadsheetCell('  =1+1'), "'  =1+1");
  assert.equal(sanitizeSpreadsheetCell('Budi Santoso'), 'Budi Santoso');

  const summary: SalesSummaryResponse = {
    period: 'TODAY',
    date_from_wib: '2026-12-14',
    date_to_wib: '2026-12-14',
    invoice_count: 1,
    gross_subtotal_idr: 30_000,
    total_discount_idr: 0,
    net_product_sales_idr: 30_000,
    total_service_charge_idr: 2_000,
    total_rounding_nominal_idr: 0,
    net_shop_revenue_idr: 32_000,
    total_tax_11_idr: 3_520,
    total_unique_payment_code_idr: 0,
    gross_collected_idr: 35_520,
    total_revenue_idr: 32_000,
    payment_split: { qr_total_idr: 0, cash_total_idr: 35_520 },
    revenue_by_category: [{ category_name: '=Category', amount_idr: 30_000 }],
    invoices: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        order_id: '22222222-2222-4222-8222-222222222222',
        invoice_number: 'INV-20261214-234567',
        receipt_lookup_code: 'SGC-234567',
        customer_name: '=HYPERLINK("http://evil.local")',
        table_code: 'T01',
        payment_method: 'CASH',
        subtotal_idr: 30_000,
        discount_idr: 0,
        service_charge_idr: 2_000,
        net_product_sales_idr: 30_000,
        tax_11_idr: 3_520,
        rounding_nominal_idr: 0,
        unique_payment_code_idr: 0,
        final_total_idr: 35_520,
        cash_received_idr: 50_000,
        cash_change_idr: 14_480,
        payment_reference: null,
        cashier_user_id: '33333333-3333-4333-8333-333333333333',
        items_snapshot_json: [
          {
            id: '44444444-4444-4444-8444-444444444444',
            order_id: '22222222-2222-4222-8222-222222222222',
            product_id: '55555555-5555-4555-8555-555555555555',
            category_name_snapshot: '+Cat',
            product_name_snapshot: '=1+1',
            unit_base_price_idr: 30_000,
            options_snapshot_json: [],
            unit_total_idr: 30_000,
            quantity: 1,
            line_subtotal_idr: 30_000,
            optional_request: null,
          },
        ],
        issued_at: '2026-12-14T03:00:00.000Z',
      },
    ],
  };

  const buffer = await generateSalesReportXlsx(summary, {
    exportedBy: 'admin',
    exportedAt: new Date('2026-12-14T03:05:00.000Z'),
    paymentMethodFilter: 'ALL',
    couponCodeFilter: null,
  });
  assert.equal(buffer.subarray(0, 2).toString('ascii'), 'PK');
});
