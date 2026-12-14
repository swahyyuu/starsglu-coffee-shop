import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  DashboardResponse,
  OrderAuditLogDto,
  OrderDto,
  PaginatedSalesExportHistoryResponse,
  SalesSummaryResponse,
} from '@starsglu/contracts';
import { buildApp } from '../../src/app.js';
import { createPgPool } from '../../src/infra/db.js';
import { runMigrations } from '../../src/infra/migrate.js';
import { createRedisClients } from '../../src/infra/redis.js';
import { seedDatabase } from '../../src/infra/seed.js';
import { loginStaffWithTotp, TEST_TOTP_SECRETS } from './authTestHelper.js';

describe('Admin Dashboard, All-Orders Audit Timeline & Sales PDF Export (US-13)', () => {
  const pool = createPgPool();
  const redis = createRedisClients();
  const app = buildApp({ logger: false, pool, redis: redis.client });

  let baseUrl = '';
  let devCookie = '';
  let adminCookie = '';
  let cashierCookie = '';
  let adminUserId = '';

  const createdOrderIds: string[] = [];
  const createdExportLogIds: string[] = [];

  const PROD_CAPPUCCINO_ID = '22222222-2222-4222-8222-222222222201';
  const PROD_SIGNATURE_ID = '22222222-2222-4222-8222-222222222202';
  const COUPON_STARS20_ID = '33333333-3333-4333-8333-333333333301';

  let qrOrderId = '';
  let cashOrderId = '';
  let prevDayOrderId = '';
  let autoCancelledOrderId = '';

  beforeAll(async () => {
    await runMigrations(pool);
    await seedDatabase(pool);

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
    adminUserId = adminAuth.user.id;

    const cashierAuth = await loginStaffWithTotp(
      baseUrl,
      'cashier',
      'StarsGluCashier#2026',
      TEST_TOTP_SECRETS.cashier,
    );
    cashierCookie = cashierAuth.cookie;

    // Clean any leftover fixtures from interrupted runs on 2026-12-07 / 2026-12-06
    const wibDec7IssuedAt = '2026-12-06T17:30:00Z'; // 2026-12-07 00:30:00 WIB
    const wibDec6IssuedAt = '2026-12-06T16:59:59Z'; // 2026-12-06 23:59:59 WIB

    const insertSettledFixture = async (opts: {
      slipCode: string;
      receiptCode: string;
      invoiceNumber: string;
      customerName: string;
      tableCode: string;
      paymentMethod: 'QR' | 'CASH';
      subtotalIdr: number;
      discountIdr: number;
      serviceChargeIdr: number;
      netIdr: number;
      taxIdr: number;
      roundingIdr: number;
      uniquePaymentCodeIdr?: number;
      finalTotalIdr: number;
      couponId?: string | null;
      couponCode?: string | null;
      productId: string;
      productName: string;
      categoryName: string;
      issuedAt: string;
    }): Promise<string> => {
      const orderId = crypto.randomUUID();
      const itemId = crypto.randomUUID();
      createdOrderIds.push(orderId);
      const taxableIdr = opts.netIdr + opts.serviceChargeIdr;

      await pool.query(
        `INSERT INTO orders (
           id, slip_code, receipt_lookup_code, source, table_code, customer_name,
           order_status, payment_status, payment_method, coupon_id, coupon_code_snapshot,
           subtotal_idr, discount_idr, service_charge_idr, taxable_idr, tax_idr, pre_rounding_total_idr,
           rounding_adjustment_idr, unique_payment_code_idr, final_total_idr, expires_at, paid_at, created_at, updated_at
         ) VALUES (
           $1, $2, $3, 'CUSTOMER_QR', $4, $5,
           'COMPLETED', 'PAID', $6, $7, $8,
           $9, $10, $11, $12, $13, $14,
           $15, $16, $17, $18, $18, $18, $18
         )`,
        [
          orderId,
          opts.slipCode,
          opts.receiptCode,
          opts.tableCode,
          opts.customerName,
          opts.paymentMethod,
          opts.couponId ?? null,
          opts.couponCode ?? null,
          opts.subtotalIdr,
          opts.discountIdr,
          opts.serviceChargeIdr,
          taxableIdr,
          opts.taxIdr,
          taxableIdr + opts.taxIdr,
          opts.roundingIdr,
          opts.uniquePaymentCodeIdr ?? 0,
          opts.finalTotalIdr,
          opts.issuedAt,
        ],
      );

      const snapshotItem = {
        id: itemId,
        order_id: orderId,
        product_id: opts.productId,
        category_name_snapshot: opts.categoryName,
        product_name_snapshot: opts.productName,
        unit_base_price_idr: opts.subtotalIdr,
        options_snapshot_json: [],
        unit_total_idr: opts.subtotalIdr,
        quantity: 1,
        line_subtotal_idr: opts.subtotalIdr,
        optional_request: null,
      };

      await pool.query(
        `INSERT INTO order_items (
           id, order_id, product_id, category_name_snapshot, product_name_snapshot,
           unit_base_price_idr, options_snapshot_json, unit_total_idr, quantity,
           line_subtotal_idr, optional_request
         ) VALUES ($1, $2, $3, $4, $5, $6, '[]'::jsonb, $6, 1, $6, NULL)`,
        [
          itemId,
          orderId,
          opts.productId,
          opts.categoryName,
          opts.productName,
          opts.subtotalIdr,
        ],
      );

      await pool.query(
        `INSERT INTO invoices (
           order_id, invoice_number, receipt_lookup_code, customer_name, table_code,
           payment_method, subtotal_idr, discount_idr, service_charge_idr, net_product_sales_idr,
           tax_11_idr, rounding_nominal_idr, unique_payment_code_idr, final_total_idr, cash_received_idr,
           cash_change_idr, payment_reference, cashier_user_id, items_snapshot_json, issued_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9, $10,
           $11, $12, $13, $14, $15,
           $16, $17, $18, $19::jsonb, $20
         )`,
        [
          orderId,
          opts.invoiceNumber,
          opts.receiptCode,
          opts.customerName,
          opts.tableCode,
          opts.paymentMethod,
          opts.subtotalIdr,
          opts.discountIdr,
          opts.serviceChargeIdr,
          opts.netIdr,
          opts.taxIdr,
          opts.roundingIdr,
          opts.uniquePaymentCodeIdr ?? 0,
          opts.finalTotalIdr,
          opts.paymentMethod === 'CASH' ? 100_000 : null,
          opts.paymentMethod === 'CASH' ? 100_000 - opts.finalTotalIdr : null,
          opts.paymentMethod === 'QR' ? 'QRIS-WIB-01' : null,
          adminUserId,
          JSON.stringify([snapshotItem]),
          opts.issuedAt,
        ],
      );

      return orderId;
    };

    // 1) QR invoice at 2026-12-07 00:30 WIB: net 30.000, service 2.000, tax 11%(32.000)=3.520, rounding 0, unique code 137, total 35.657
    qrOrderId = await insertSettledFixture({
      slipCode: 'SGC-W7QR23',
      receiptCode: 'SGC-W7QR23',
      invoiceNumber: 'INV-20261207-W7QR23',
      customerName: 'WIB QR Guest',
      tableCode: 'T01',
      paymentMethod: 'QR',
      subtotalIdr: 30_000,
      discountIdr: 0,
      serviceChargeIdr: 2_000,
      netIdr: 30_000,
      taxIdr: 3_520,
      roundingIdr: 0,
      uniquePaymentCodeIdr: 137,
      finalTotalIdr: 35_657,
      productId: PROD_SIGNATURE_ID,
      productName: 'StarsGlu Signature Latte',
      categoryName: 'Coffee',
      issuedAt: wibDec7IssuedAt,
    });

    // 2) CASH invoice at 2026-12-07 00:30 WIB: net 61.742, service 2.000, tax 11%(63.742)=7.012, rounding 246, total 71.000
    cashOrderId = await insertSettledFixture({
      slipCode: 'SGC-W7CS23',
      receiptCode: 'SGC-W7CS23',
      invoiceNumber: 'INV-20261207-W7CS23',
      customerName: 'WIB Cash Guest',
      tableCode: 'T02',
      paymentMethod: 'CASH',
      subtotalIdr: 61_742,
      discountIdr: 0,
      serviceChargeIdr: 2_000,
      netIdr: 61_742,
      taxIdr: 7_012,
      roundingIdr: 246,
      finalTotalIdr: 71_000,
      productId: PROD_CAPPUCCINO_ID,
      productName: 'Cappuccino Latte',
      categoryName: 'Coffee',
      issuedAt: wibDec7IssuedAt,
    });

    // 3) Previous WIB day invoice (2026-12-06 23:59:59 WIB = 2026-12-06T16:59:59Z) with STARS20
    // net 40.000 + service 2.000 = 42.000 -> tax 4.620 -> 46.620 -> rounding +380 -> total 47.000
    prevDayOrderId = await insertSettledFixture({
      slipCode: 'SGC-W6CS23',
      receiptCode: 'SGC-W6CS23',
      invoiceNumber: 'INV-20261206-W6CS23',
      customerName: 'WIB Prev Day Guest',
      tableCode: 'T03',
      paymentMethod: 'CASH',
      subtotalIdr: 50_000,
      discountIdr: 10_000,
      serviceChargeIdr: 2_000,
      netIdr: 40_000,
      taxIdr: 4_620,
      roundingIdr: 380,
      finalTotalIdr: 47_000,
      couponId: COUPON_STARS20_ID,
      couponCode: 'STARS20',
      productId: PROD_CAPPUCCINO_ID,
      productName: 'Cappuccino Latte',
      categoryName: 'Coffee',
      issuedAt: wibDec6IssuedAt,
    });

    // 4) Chronological audit fixture: Cashier edit + SYSTEM 30m auto-cancel
    autoCancelledOrderId = crypto.randomUUID();
    createdOrderIds.push(autoCancelledOrderId);
    await pool.query(
      `INSERT INTO orders (
         id, slip_code, receipt_lookup_code, source, table_code, customer_name,
         order_status, payment_status, payment_method,
         subtotal_idr, discount_idr, taxable_idr, tax_idr, pre_rounding_total_idr,
         rounding_adjustment_idr, final_total_idr, cancel_reason,
         expires_at, created_at, updated_at
       ) VALUES (
         $1, 'SGC-AU3M23', 'SGC-AU3M23', 'CUSTOMER_QR', 'T09', 'Audit Timeline Guest',
         'CANCELLED', 'UNPAID', 'CASH',
         32000, 0, 32000, 3520, 35520,
         0, 35520, 'AUTO_CANCELLED_UNPAID_30M',
         '2026-12-07T02:00:00Z', '2026-12-07T01:30:00Z', '2026-12-07T02:01:00Z'
       )`,
      [autoCancelledOrderId],
    );
    await pool.query(
      `INSERT INTO order_items (
         order_id, product_id, category_name_snapshot, product_name_snapshot,
         unit_base_price_idr, options_snapshot_json, unit_total_idr, quantity,
         line_subtotal_idr, optional_request
       ) VALUES ($1, $2, 'Coffee', 'Cappuccino Latte', 32000, '[]'::jsonb, 32000, 1, 32000, NULL)`,
      [autoCancelledOrderId, PROD_CAPPUCCINO_ID],
    );
    await pool.query(
      `INSERT INTO order_audit_logs (
         order_id, actor_type, actor_user_id, actor_role, action,
         before_snapshot_json, after_snapshot_json, metadata_json, created_at
       ) VALUES
       ($1, 'GUEST', NULL, 'GUEST', 'ORDER_CREATED', NULL, '{"subtotal_idr":64000}'::jsonb, NULL, '2026-12-07T01:30:00Z'),
       ($1, 'STAFF', $2, 'ADMIN', 'ORDER_EDITED_BY_CASHIER', '{"subtotal_idr":64000}'::jsonb, '{"subtotal_idr":32000}'::jsonb, NULL, '2026-12-07T01:35:00Z'),
       ($1, 'SYSTEM', NULL, 'SYSTEM', 'AUTO_CANCELLED_UNPAID_30M', '{"order_status":"WAITING_PAYMENT"}'::jsonb, '{"order_status":"CANCELLED"}'::jsonb, '{"worker":"unpaidAutoCancel"}'::jsonb, '2026-12-07T02:01:00Z')`,
      [autoCancelledOrderId, adminUserId],
    );
  });

  afterAll(async () => {
    if (createdExportLogIds.length > 0) {
      await pool.query(`DELETE FROM sales_report_export_logs WHERE id = ANY($1::uuid[])`, [
        createdExportLogIds,
      ]);
    }
    if (createdOrderIds.length > 0) {
      await pool.query(`DELETE FROM invoices WHERE order_id = ANY($1::uuid[])`, [createdOrderIds]);
      await pool.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    await app.close();
    await redis.close();
    await pool.end();
  });

  it('reconciles WIB midnight boundary sales and Rounding Nominal category (PRD FR-14, Review Focus #1)', async () => {
    const res = await fetch(
      `${baseUrl}/api/v1/admin/sales?period=TODAY&reference_date=2026-12-07`,
      { headers: { cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as SalesSummaryResponse;

    expect(body.period).toBe('TODAY');
    expect(body.date_from_wib).toBe('2026-12-07');
    expect(body.date_to_wib).toBe('2026-12-07');
    expect(body.invoice_count).toBe(2);
    expect(body.gross_subtotal_idr).toBe(91_742);
    expect(body.total_discount_idr).toBe(0);
    expect(body.net_product_sales_idr).toBe(91_742);
    expect(body.total_service_charge_idr).toBe(4_000);
    expect(body.total_rounding_nominal_idr).toBe(246);
    expect(body.net_shop_revenue_idr).toBe(95_988);
    expect(body.total_revenue_idr).toBe(95_988);
    expect(body.total_tax_11_idr).toBe(10_532);
    expect(body.total_unique_payment_code_idr).toBe(137);
    expect(body.gross_collected_idr).toBe(106_657);
    // Net Shop Revenue strictly excludes 11% PB1 tax AND QRIS unique payment code
    expect(
      body.net_product_sales_idr + body.total_service_charge_idr + body.total_rounding_nominal_idr,
    ).toBe(body.net_shop_revenue_idr);
    expect(
      body.net_shop_revenue_idr + body.total_tax_11_idr + body.total_unique_payment_code_idr,
    ).toBe(body.gross_collected_idr);
    expect(body.payment_split).toEqual({
      qr_total_idr: 35_657,
      cash_total_idr: 71_000,
    });
    expect(body.revenue_by_category).toContainEqual({
      category_name: 'Service Charge',
      amount_idr: 4_000,
    });
    expect(body.revenue_by_category).toContainEqual({
      category_name: 'Rounding Nominal',
      amount_idr: 246,
    });
    expect(body.revenue_by_category).toContainEqual({
      category_name: 'Coffee',
      amount_idr: 91_742,
    });
    expect(body.invoices.map((i) => i.order_id).sort()).toEqual([qrOrderId, cashOrderId].sort());

    // Confirm 2026-12-06T16:59:59Z fell into 2026-12-06 WIB, not 2026-12-07
    const prevRes = await fetch(
      `${baseUrl}/api/v1/admin/sales?period=TODAY&reference_date=2026-12-06&coupon_code=STARS20`,
      { headers: { cookie: adminCookie } },
    );
    expect(prevRes.status).toBe(200);
    const prevBody = (await prevRes.json()) as SalesSummaryResponse;
    expect(prevBody.invoice_count).toBe(1);
    expect(prevBody.invoices[0]?.order_id).toBe(prevDayOrderId);
    expect(prevBody.total_service_charge_idr).toBe(2_000);
    expect(prevBody.total_rounding_nominal_idr).toBe(380);
    expect(prevBody.net_shop_revenue_idr).toBe(42_380);
    expect(prevBody.total_tax_11_idr).toBe(4_620);
    expect(prevBody.gross_collected_idr).toBe(47_000);

    // Confirm WEEKLY (ISO week starting Monday 2026-12-07) and MONTHLY (Dec 2026)
    const weeklyRes = await fetch(
      `${baseUrl}/api/v1/admin/sales?period=WEEKLY&reference_date=2026-12-07&payment_method=CASH`,
      { headers: { cookie: adminCookie } },
    );
    expect(weeklyRes.status).toBe(200);
    const weeklyBody = (await weeklyRes.json()) as SalesSummaryResponse;
    expect(weeklyBody.date_from_wib).toBe('2026-12-07');
    expect(weeklyBody.date_to_wib).toBe('2026-12-13');
    expect(weeklyBody.invoices.some((i) => i.order_id === cashOrderId)).toBe(true);
    expect(weeklyBody.invoices.some((i) => i.order_id === qrOrderId)).toBe(false);

    const monthlyRes = await fetch(
      `${baseUrl}/api/v1/admin/sales?period=MONTHLY&reference_date=2026-12-07`,
      { headers: { cookie: adminCookie } },
    );
    expect(monthlyRes.status).toBe(200);
    const monthlyBody = (await monthlyRes.json()) as SalesSummaryResponse;
    expect(monthlyBody.date_from_wib).toBe('2026-12-01');
    expect(monthlyBody.date_to_wib).toBe('2026-12-31');
    expect(monthlyBody.invoice_count).toBeGreaterThanOrEqual(3);
  });

  it('returns Admin dashboard KPIs, Rounding Nominal category, top products & recent orders', async () => {
    const res = await fetch(`${baseUrl}/api/v1/admin/dashboard?range=30d`, {
      headers: { cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    const dash = (await res.json()) as DashboardResponse;

    expect(dash.range).toBe('30d');
    expect(dash.net_shop_revenue_idr).toBeGreaterThanOrEqual(138_368);
    expect(dash.total_revenue_idr).toBe(dash.net_shop_revenue_idr);
    expect(dash.total_service_charge_idr).toBeGreaterThanOrEqual(6_000);
    expect(dash.total_tax_11_idr).toBeGreaterThanOrEqual(15_152);
    expect(dash.total_rounding_nominal_idr).toBeGreaterThanOrEqual(626);
    expect(dash.total_unique_payment_code_idr).toBeGreaterThanOrEqual(137);
    expect(dash.gross_collected_idr).toBe(
      dash.net_shop_revenue_idr + dash.total_tax_11_idr + dash.total_unique_payment_code_idr,
    );
    expect(dash.service_charge_idr).toBeGreaterThanOrEqual(0);
    expect(dash.total_products).toBeGreaterThanOrEqual(5);
    expect(dash.all_time_completed_orders).toBeGreaterThanOrEqual(3);
    expect(dash.revenue_by_category).toContainEqual({
      category_name: 'Rounding Nominal',
      amount_idr: dash.total_rounding_nominal_idr,
    });
    expect(dash.revenue_series.length).toBeGreaterThanOrEqual(1);
    expect(dash.top_products.length).toBeGreaterThanOrEqual(1);
    expect(dash.top_products.length).toBeLessThanOrEqual(5);
    expect(dash.recent_orders.length).toBeGreaterThanOrEqual(1);
    expect(dash.recent_orders.length).toBeLessThanOrEqual(10);
    expect(
      dash.recent_orders.every(
        (o) => o.order_status === 'COMPLETED' || o.order_status === 'CANCELLED',
      ),
    ).toBe(true);

    const sevenDayRes = await fetch(`${baseUrl}/api/v1/admin/dashboard?range=7d`, {
      headers: { cookie: adminCookie },
    });
    expect(sevenDayRes.status).toBe(200);

    // Item #8: Today preset and custom WIB date range
    const todayRes = await fetch(`${baseUrl}/api/v1/admin/dashboard?range=today`, {
      headers: { cookie: adminCookie },
    });
    expect(todayRes.status).toBe(200);
    const todayDash = (await todayRes.json()) as DashboardResponse;
    expect(todayDash.range).toBe('today');
    expect(todayDash.revenue_series.length).toBe(1);

    const customRes = await fetch(
      `${baseUrl}/api/v1/admin/dashboard?range=custom&date_from=2026-12-06&date_to=2026-12-07`,
      { headers: { cookie: adminCookie } },
    );
    expect(customRes.status).toBe(200);
    const customDash = (await customRes.json()) as DashboardResponse;
    expect(customDash.range).toBe('custom');
    expect(customDash.date_from_wib).toBe('2026-12-06');
    expect(customDash.date_to_wib).toBe('2026-12-07');
    expect(customDash.net_shop_revenue_idr).toBeGreaterThanOrEqual(138_368);
    expect(customDash.total_tax_11_idr).toBeGreaterThanOrEqual(15_152);
  });

  it('exports application/pdf sales report and writes sales_report_export_logs audit entry', async () => {
    const exportRes = await fetch(`${baseUrl}/api/v1/admin/sales/export-pdf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        period: 'TODAY',
        reference_date: '2026-12-07',
        payment_method: 'ALL',
      }),
    });
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get('content-type')).toContain('application/pdf');

    const pdfBytes = new Uint8Array(await exportRes.arrayBuffer());
    const header = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
    expect(header).toBe('%PDF-');
    expect(pdfBytes.byteLength).toBeGreaterThan(500);

    // Batch 2.5I Item #8: ADMIN receives 403 FORBIDDEN on export-history; DEVELOPER gets paginated response with actor_full_name
    const adminHistoryRes = await fetch(`${baseUrl}/api/v1/admin/sales/export-history`, {
      headers: { cookie: adminCookie },
    });
    expect(adminHistoryRes.status).toBe(403);

    const historyRes = await fetch(`${baseUrl}/api/v1/admin/sales/export-history?page=1&page_size=10`, {
      headers: { cookie: devCookie },
    });
    expect(historyRes.status).toBe(200);
    const historyPayload = (await historyRes.json()) as PaginatedSalesExportHistoryResponse;
    expect(historyPayload.items.length).toBeGreaterThanOrEqual(1);
    expect(historyPayload.page).toBe(1);
    expect(historyPayload.page_size).toBe(10);

    const latest = historyPayload.items[0]!;
    createdExportLogIds.push(latest.id);
    expect(latest.actor_username).toBe('admin');
    expect(latest.actor_full_name).toBe('Sari Wulandari');
    expect(latest.period).toBe('TODAY');
    expect(latest.invoice_count).toBe(2);
    expect(latest.total_revenue_idr).toBe(95_988);
    expect(latest.total_rounding_nominal_idr).toBe(246);

    // Items #6, #11, #14: Date-range PDF and Specific-date Excel (.xlsx) export via /api/v1/admin/sales/export
    const rangePdfRes = await fetch(`${baseUrl}/api/v1/admin/sales/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        format: 'PDF',
        date_mode: 'DATE_RANGE',
        date_from: '2026-12-06',
        date_to: '2026-12-07',
        payment_method: 'ALL',
      }),
    });
    expect(rangePdfRes.status).toBe(200);
    expect(rangePdfRes.headers.get('content-type')).toContain('application/pdf');
    const rangePdfBytes = new Uint8Array(await rangePdfRes.arrayBuffer());
    expect(Buffer.from(rangePdfBytes.subarray(0, 5)).toString('ascii')).toBe('%PDF-');
    expect(rangePdfBytes.byteLength).toBeGreaterThan(1000);

    const xlsxRes = await fetch(`${baseUrl}/api/v1/admin/sales/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        format: 'XLSX',
        date_mode: 'SPECIFIC_DATE',
        specific_date: '2026-12-07',
        payment_method: 'ALL',
      }),
    });
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get('content-type')).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const xlsxBytes = new Uint8Array(await xlsxRes.arrayBuffer());
    expect(xlsxBytes[0]).toBe(0x50); // 'P'
    expect(xlsxBytes[1]).toBe(0x4b); // 'K' (ZIP container for .xlsx)
    expect(xlsxBytes.byteLength).toBeGreaterThan(500);

    const historyAfterRes = await fetch(
      `${baseUrl}/api/v1/admin/sales/export-history?page=1&page_size=10`,
      { headers: { cookie: devCookie } },
    );
    const historyAfter = (await historyAfterRes.json()) as PaginatedSalesExportHistoryResponse;
    createdExportLogIds.push(historyAfter.items[0]!.id, historyAfter.items[1]!.id);
    expect(historyAfter.items[0]!.filter_snapshot_json).toMatchObject({
      format: 'XLSX',
      date_from_wib: '2026-12-07',
      date_to_wib: '2026-12-07',
    });
    expect(historyAfter.items[0]!.total_revenue_idr).toBe(95_988);
    expect(historyAfter.items[1]!.filter_snapshot_json).toMatchObject({
      format: 'PDF',
      date_from_wib: '2026-12-06',
      date_to_wib: '2026-12-07',
    });

    // Date-filtered export history query
    const filteredHistoryRes = await fetch(
      `${baseUrl}/api/v1/admin/sales/export-history?date_mode=SPECIFIC_DATE&specific_date=2026-12-05&page=1&page_size=10`,
      { headers: { cookie: devCookie } },
    );
    expect(filteredHistoryRes.status).toBe(200);
    const filteredHistory = (await filteredHistoryRes.json()) as PaginatedSalesExportHistoryResponse;
    expect(filteredHistory.items.length).toBeGreaterThanOrEqual(1);
    expect(filteredHistory.items[0]!.actor_full_name).toBe('Raka Pratama');

    // Batch 2.5K Item #4: Multi-criteria filtering (Full Name, Actor, Format, Date Mode)
    const xlsxAdminRes = await fetch(
      `${baseUrl}/api/v1/admin/sales/export-history?format=XLSX&actor=admin&full_name=wulan&page=1&page_size=10`,
      { headers: { cookie: devCookie } },
    );
    expect(xlsxAdminRes.status).toBe(200);
    const xlsxAdminPayload = (await xlsxAdminRes.json()) as PaginatedSalesExportHistoryResponse;
    expect(xlsxAdminPayload.items.length).toBeGreaterThanOrEqual(1);
    for (const row of xlsxAdminPayload.items) {
      expect(row.filter_snapshot_json.format).toBe('XLSX');
      expect(row.actor_username).toBe('admin');
      expect(row.actor_full_name).toBe('Sari Wulandari');
    }

    const pdfDevCombinedRes = await fetch(
      `${baseUrl}/api/v1/admin/sales/export-history?format=PDF&actor=developer&full_name=Raka&date_mode=SPECIFIC_DATE&specific_date=2026-12-05&page=1&page_size=10`,
      { headers: { cookie: devCookie } },
    );
    expect(pdfDevCombinedRes.status).toBe(200);
    const pdfDevCombined = (await pdfDevCombinedRes.json()) as PaginatedSalesExportHistoryResponse;
    expect(pdfDevCombined.items.length).toBeGreaterThanOrEqual(1);
    expect(pdfDevCombined.items[0]!.filter_snapshot_json.format).toBe('PDF');

    const emptyDevXlsxRes = await fetch(
      `${baseUrl}/api/v1/admin/sales/export-history?format=XLSX&actor=developer&date_mode=SPECIFIC_DATE&specific_date=2026-12-05`,
      { headers: { cookie: devCookie } },
    );
    expect(emptyDevXlsxRes.status).toBe(200);
    const emptyDevXlsx = (await emptyDevXlsxRes.json()) as PaginatedSalesExportHistoryResponse;
    expect(emptyDevXlsx.total).toBe(0);
  });

  it('restricts GET /api/v1/admin/orders strictly to COMPLETED and CANCELLED endpoint orders (Item #20)', async () => {
    const allEndpointRes = await fetch(`${baseUrl}/api/v1/admin/orders`, {
      headers: { cookie: adminCookie },
    });
    expect(allEndpointRes.status).toBe(200);
    const allEndpoint = (await allEndpointRes.json()) as OrderDto[];
    expect(allEndpoint.length).toBeGreaterThanOrEqual(3);
    for (const ord of allEndpoint) {
      expect(['COMPLETED', 'CANCELLED']).toContain(ord.order_status);
    }

    const badStatusRes = await fetch(`${baseUrl}/api/v1/admin/orders?order_status=WAITING_PAYMENT`, {
      headers: { cookie: adminCookie },
    });
    expect(badStatusRes.status).toBe(400);
  });

  it('filters Admin orders and returns chronological order_audit_logs timeline', async () => {
    const listRes = await fetch(
      `${baseUrl}/api/v1/admin/orders?q=SGC-W7CS23&order_status=COMPLETED&payment_method=CASH`,
      { headers: { cookie: adminCookie } },
    );
    expect(listRes.status).toBe(200);
    const orders = (await listRes.json()) as OrderDto[];
    expect(orders.length).toBe(1);
    expect(orders[0]?.id).toBe(cashOrderId);
    expect(orders[0]?.invoice?.invoice_number).toBe('INV-20261207-W7CS23');

    const auditRes = await fetch(`${baseUrl}/api/v1/admin/orders/${autoCancelledOrderId}/audit`, {
      headers: { cookie: adminCookie },
    });
    expect(auditRes.status).toBe(200);
    const logs = (await auditRes.json()) as OrderAuditLogDto[];
    expect(logs.map((l) => l.action)).toEqual([
      'ORDER_CREATED',
      'ORDER_EDITED_BY_CASHIER',
      'AUTO_CANCELLED_UNPAID_30M',
    ]);
    expect(logs[0]?.actor_full_name).toBe('Guest Customer');
    expect(logs[1]?.actor_username).toBe('admin');
    expect(logs[1]?.actor_full_name).toBe('Sari Wulandari');
    expect(logs[2]?.actor_type).toBe('SYSTEM');
    expect(logs[2]?.actor_full_name).toBe('System Worker');

    const missingRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/00000000-0000-4000-8000-000000000000/audit`,
      { headers: { cookie: adminCookie } },
    );
    expect(missingRes.status).toBe(404);
  });

  it('strictly blocks CASHIER (403) and unauthenticated callers (401) on all Task 13 Admin routes', async () => {
    const routes: Array<{ method: string; path: string }> = [
      { method: 'GET', path: '/api/v1/admin/orders' },
      { method: 'GET', path: `/api/v1/admin/orders/${cashOrderId}/audit` },
      { method: 'GET', path: '/api/v1/admin/dashboard?range=30d' },
      { method: 'GET', path: '/api/v1/admin/sales?period=TODAY' },
      { method: 'POST', path: '/api/v1/admin/sales/export-pdf' },
      { method: 'GET', path: '/api/v1/admin/sales/export-history' },
    ];

    for (const route of routes) {
      const unauthRes = await fetch(`${baseUrl}${route.path}`, {
        method: route.method,
        ...(route.method === 'POST'
          ? { headers: { 'content-type': 'application/json' }, body: '{}' }
          : {}),
      });
      expect(unauthRes.status).toBe(401);

      const cashierRes = await fetch(`${baseUrl}${route.path}`, {
        method: route.method,
        headers: {
          cookie: cashierCookie,
          ...(route.method === 'POST' ? { 'content-type': 'application/json' } : {}),
        },
        ...(route.method === 'POST' ? { body: '{}' } : {}),
      });
      expect(cashierRes.status).toBe(403);
      const errBody = (await cashierRes.json()) as { error: { code: string } };
      expect(errBody.error.code).toBe('FORBIDDEN');
    }
  });

  it('L-03: escapes % and _ LIKE wildcards in /api/v1/admin/orders search', async () => {
    const percentRes = await fetch(`${baseUrl}/api/v1/admin/orders?q=%25`, {
      headers: { cookie: adminCookie },
    });
    expect(percentRes.status).toBe(200);
    const percentOrders = (await percentRes.json()) as OrderDto[];
    expect(percentOrders).toEqual([]);

    const underscoreRes = await fetch(`${baseUrl}/api/v1/admin/orders?q=_`, {
      headers: { cookie: adminCookie },
    });
    expect(underscoreRes.status).toBe(200);
    const underscoreOrders = (await underscoreRes.json()) as OrderDto[];
    expect(underscoreOrders).toEqual([]);
  });
});
