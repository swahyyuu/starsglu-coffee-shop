import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  COUPON_CODE_REGEX,
  formatWibDateKey,
  type DashboardRange,
  type DashboardResponse,
  type PaginatedSalesExportHistoryResponse,
  type RevenueByCategoryItem,
  type RevenueSeriesPoint,
  type SalesExportFormat,
  type SalesExportLogDto,
  type SalesPeriod,
  type SalesSummaryResponse,
  type StaffUserDto,
  type TopProductSales,
} from '@starsglu/contracts';
import {
  addDaysWibIso,
  buildAuditWhere,
  isValidWibCalendarDate,
  parseAuditHistoryQuery,
} from '../../infra/auditFilters.js';
import { AppError } from '../../infra/errors.js';
import { loadOrdersByIds, mapInvoiceRow, type InvoiceRow } from '../orders/orders.service.js';
import { getServiceChargeIdr } from '../settings/settings.service.js';
import { generateSalesReportXlsx } from './salesExcel.js';
import { generateSalesReportPdf } from './salesPdf.js';

function formatWibIsoDate(date: Date): string {
  const key = formatWibDateKey(date);
  return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
}

const isValidCalendarDate = isValidWibCalendarDate;
const addDaysIso = addDaysWibIso;

function startOfIsoWeekIso(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  const dayOffsetFromMonday = (dt.getUTCDay() + 6) % 7;
  return addDaysIso(dateStr, -dayOffsetFromMonday);
}

function startOfMonthIso(dateStr: string): string {
  return `${dateStr.slice(0, 7)}-01`;
}

function addMonthsToMonthStart(monthStartIso: string, deltaMonths: number): string {
  const [y, m] = monthStartIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1 + deltaMonths, 1));
  return dt.toISOString().slice(0, 10);
}

function computeWibSalesBounds(
  period: SalesPeriod,
  referenceDateWib: string,
): { startWib: string; endExclusiveWib: string; dateFromWib: string; dateToWib: string } {
  if (period === 'TODAY') {
    return {
      startWib: referenceDateWib,
      endExclusiveWib: addDaysIso(referenceDateWib, 1),
      dateFromWib: referenceDateWib,
      dateToWib: referenceDateWib,
    };
  }

  if (period === 'WEEKLY') {
    const weekStart = startOfIsoWeekIso(referenceDateWib);
    return {
      startWib: weekStart,
      endExclusiveWib: addDaysIso(weekStart, 7),
      dateFromWib: weekStart,
      dateToWib: addDaysIso(weekStart, 6),
    };
  }

  const monthStart = startOfMonthIso(referenceDateWib);
  const nextMonthStart = addMonthsToMonthStart(monthStart, 1);
  return {
    startWib: monthStart,
    endExclusiveWib: nextMonthStart,
    dateFromWib: monthStart,
    dateToWib: addDaysIso(nextMonthStart, -1),
  };
}

const dashboardRangeEnum = z.enum([
  'today',
  '7d',
  '30d',
  '12m',
  'custom',
]) satisfies z.ZodType<DashboardRange>;
const salesPeriodEnum = z.enum([
  'TODAY',
  'WEEKLY',
  'MONTHLY',
  'CUSTOM',
]) satisfies z.ZodType<SalesPeriod>;
const exportFormatEnum = z.enum(['PDF', 'XLSX']) satisfies z.ZodType<SalesExportFormat>;

const dashboardQuerySchema = z.object({
  range: dashboardRangeEnum.default('30d'),
  date_from: z.string().trim().optional(),
  date_to: z.string().trim().optional(),
});

const salesFilterSchema = z.object({
  period: salesPeriodEnum.default('TODAY'),
  reference_date: z.string().trim().optional(),
  specific_date: z.string().trim().optional(),
  date_from: z.string().trim().optional(),
  date_to: z.string().trim().optional(),
  date_mode: z.enum(['SPECIFIC_DATE', 'DATE_RANGE', 'PERIOD']).optional(),
  format: exportFormatEnum.default('PDF'),
  payment_method: z.enum(['ALL', 'QR', 'CASH']).default('ALL'),
  coupon_code: z.string().trim().optional(),
});

function daysBetweenIso(startIso: string, endIso: string): number {
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const startUtc = Date.UTC(sy!, sm! - 1, sd!);
  const endUtc = Date.UTC(ey!, em! - 1, ed!);
  return Math.round((endUtc - startUtc) / 86_400_000);
}

function parseSalesFilterInput(rawInput: unknown, errorMessage: string): {
  period: SalesPeriod;
  reference_date?: string;
  specific_date?: string;
  date_from?: string;
  date_to?: string;
  date_mode?: 'SPECIFIC_DATE' | 'DATE_RANGE' | 'PERIOD';
  format: SalesExportFormat;
  payment_method: 'ALL' | 'QR' | 'CASH';
  coupon_code?: string;
} {
  const parsed = salesFilterSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', errorMessage, {
      issues: parsed.error.issues,
    });
  }

  const refDate = parsed.data.reference_date || undefined;
  if (refDate !== undefined && !isValidCalendarDate(refDate)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'reference_date must be a valid YYYY-MM-DD WIB calendar date.',
    );
  }

  const specificDate = parsed.data.specific_date || undefined;
  if (specificDate !== undefined && !isValidCalendarDate(specificDate)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'specific_date must be a valid YYYY-MM-DD WIB calendar date.',
    );
  }

  const dateFrom = parsed.data.date_from || undefined;
  const dateTo = parsed.data.date_to || undefined;
  if (dateFrom !== undefined && !isValidCalendarDate(dateFrom)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'date_from must be a valid YYYY-MM-DD WIB calendar date.',
    );
  }
  if (dateTo !== undefined && !isValidCalendarDate(dateTo)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'date_to must be a valid YYYY-MM-DD WIB calendar date.',
    );
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'date_from must be on or before date_to.',
    );
  }

  const couponCode = parsed.data.coupon_code
    ? parsed.data.coupon_code.toUpperCase()
    : undefined;
  if (couponCode !== undefined && !COUPON_CODE_REGEX.test(couponCode)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid coupon_code filter.');
  }

  return {
    period: parsed.data.period,
    reference_date: refDate,
    specific_date: specificDate,
    date_from: dateFrom,
    date_to: dateTo,
    date_mode: parsed.data.date_mode,
    format: parsed.data.format,
    payment_method: parsed.data.payment_method,
    coupon_code: couponCode,
  };
}

interface ExportLogRow {
  id: string;
  actor_user_id: string | null;
  actor_username: string | null;
  actor_full_name: string;
  period: SalesPeriod;
  filter_snapshot_json: Record<string, unknown>;
  invoice_count: number;
  total_revenue_idr: number;
  total_rounding_nominal_idr: number;
  exported_at: Date | string;
}

function buildCategoryAndTopProductAggregates(invoices: ReturnType<typeof mapInvoiceRow>[]): {
  categoryMap: Map<string, number>;
  topProductsMap: Map<string, TopProductSales>;
} {
  const categoryMap = new Map<string, number>();
  const topProductsMap = new Map<string, TopProductSales>();

  for (const inv of invoices) {
    for (const item of inv.items_snapshot_json) {
      const catName = item.category_name_snapshot || 'Other';
      categoryMap.set(catName, (categoryMap.get(catName) ?? 0) + item.line_subtotal_idr);

      const existing = topProductsMap.get(item.product_id);
      if (existing) {
        existing.units_sold += item.quantity;
        existing.revenue_idr += item.line_subtotal_idr;
      } else {
        topProductsMap.set(item.product_id, {
          product_id: item.product_id,
          product_name: item.product_name_snapshot,
          units_sold: item.quantity,
          revenue_idr: item.line_subtotal_idr,
        });
      }
    }
  }

  return { categoryMap, topProductsMap };
}

export async function getDashboardSummary(
  pool: Pool,
  rawQuery: unknown,
): Promise<DashboardResponse> {
  const parsed = dashboardQuerySchema.safeParse(rawQuery ?? {});
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid dashboard range parameter.', {
      issues: parsed.error.issues,
    });
  }

  const { range, date_from: rawDateFrom, date_to: rawDateTo } = parsed.data;
  const todayWib = formatWibIsoDate(new Date());
  let endExclusiveWib = addDaysIso(todayWib, 1);

  const seriesMap = new Map<string, { total_revenue_idr: number; rounding_nominal_idr: number }>();
  let startWib = todayWib;
  let dateToWib = todayWib;
  let monthlyBuckets = false;

  if (range === 'today') {
    startWib = todayWib;
    dateToWib = todayWib;
    endExclusiveWib = addDaysIso(todayWib, 1);
    seriesMap.set(todayWib, { total_revenue_idr: 0, rounding_nominal_idr: 0 });
  } else if (range === '7d') {
    startWib = addDaysIso(todayWib, -6);
    for (let i = 6; i >= 0; i -= 1) {
      seriesMap.set(addDaysIso(todayWib, -i), { total_revenue_idr: 0, rounding_nominal_idr: 0 });
    }
  } else if (range === '30d') {
    startWib = addDaysIso(todayWib, -29);
    for (let i = 29; i >= 0; i -= 1) {
      seriesMap.set(addDaysIso(todayWib, -i), { total_revenue_idr: 0, rounding_nominal_idr: 0 });
    }
  } else if (range === 'custom') {
    const customFrom = rawDateFrom || todayWib;
    const customTo = rawDateTo || customFrom;
    if (!isValidCalendarDate(customFrom) || !isValidCalendarDate(customTo)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Custom dashboard dates must be YYYY-MM-DD WIB.');
    }
    if (customFrom > customTo) {
      throw new AppError(400, 'VALIDATION_ERROR', 'From date must be on or before To date.');
    }
    const daySpan = daysBetweenIso(customFrom, customTo);
    if (daySpan > 366) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Custom dashboard date range cannot exceed 366 days.');
    }
    startWib = customFrom;
    dateToWib = customTo;
    endExclusiveWib = addDaysIso(customTo, 1);
    monthlyBuckets = daySpan > 62;
    if (monthlyBuckets) {
      let cursor = startOfMonthIso(customFrom);
      const endMonth = startOfMonthIso(customTo);
      while (cursor <= endMonth) {
        seriesMap.set(cursor.slice(0, 7), { total_revenue_idr: 0, rounding_nominal_idr: 0 });
        cursor = addMonthsToMonthStart(cursor, 1);
      }
    } else {
      for (let i = 0; i <= daySpan; i += 1) {
        seriesMap.set(addDaysIso(customFrom, i), { total_revenue_idr: 0, rounding_nominal_idr: 0 });
      }
    }
  } else {
    monthlyBuckets = true;
    const currentMonthStart = startOfMonthIso(todayWib);
    startWib = addMonthsToMonthStart(currentMonthStart, -11);
    for (let i = 11; i >= 0; i -= 1) {
      const monthKey = addMonthsToMonthStart(currentMonthStart, -i).slice(0, 7);
      seriesMap.set(monthKey, { total_revenue_idr: 0, rounding_nominal_idr: 0 });
    }
  }

  const [invoicesRes, productsCountRes, completedCountRes, recentOrderIdsRes, currentServiceChargeIdr] = await Promise.all([
    pool.query<InvoiceRow>(
      `SELECT i.id, i.order_id, i.invoice_number, i.receipt_lookup_code, i.customer_name,
              i.table_code, i.payment_method, i.subtotal_idr, i.discount_idr, i.service_charge_idr,
              i.net_product_sales_idr, i.tax_11_idr, i.rounding_nominal_idr, i.unique_payment_code_idr,
              i.final_total_idr, i.cash_received_idr, i.cash_change_idr,
              i.payment_reference, i.cashier_user_id,
              COALESCE(i.cashier_username_snapshot, su.username) AS cashier_username,
              i.items_snapshot_json, i.issued_at
       FROM invoices i
       LEFT JOIN staff_users su ON su.id = i.cashier_user_id
       WHERE i.issued_at >= (($1::date)::timestamp AT TIME ZONE 'Asia/Jakarta')
         AND i.issued_at < (($2::date)::timestamp AT TIME ZONE 'Asia/Jakarta')
       ORDER BY i.issued_at DESC`,
      [startWib, endExclusiveWib],
    ),
    pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM products WHERE archived_at IS NULL`,
    ),
    pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM orders
       WHERE payment_status = 'PAID' OR order_status = 'COMPLETED'`,
    ),
    pool.query<{ id: string }>(
      `SELECT id
       FROM orders
       WHERE order_status IN ('COMPLETED', 'CANCELLED')
       ORDER BY created_at DESC
       LIMIT 10`,
    ),
    getServiceChargeIdr(pool),
  ]);

  const invoices = invoicesRes.rows.map(mapInvoiceRow);
  const recentOrders = await loadOrdersByIds(
    pool,
    recentOrderIdsRes.rows.map((row) => row.id),
  );

  let netShopRevenueIdr = 0;
  let totalServiceChargeIdr = 0;
  let totalTax11Idr = 0;
  let totalRoundingNominalIdr = 0;
  let totalUniquePaymentCodeIdr = 0;
  let grossCollectedIdr = 0;

  for (const inv of invoices) {
    const invShopRevenue =
      inv.net_product_sales_idr + inv.service_charge_idr + inv.rounding_nominal_idr;
    netShopRevenueIdr += invShopRevenue;
    totalServiceChargeIdr += inv.service_charge_idr;
    totalTax11Idr += inv.tax_11_idr;
    totalRoundingNominalIdr += inv.rounding_nominal_idr;
    totalUniquePaymentCodeIdr += inv.unique_payment_code_idr ?? 0;
    grossCollectedIdr += inv.final_total_idr;

    const wibDate = formatWibIsoDate(new Date(inv.issued_at));
    const bucketKey = monthlyBuckets ? wibDate.slice(0, 7) : wibDate;
    const point = seriesMap.get(bucketKey) ?? {
      total_revenue_idr: 0,
      rounding_nominal_idr: 0,
    };
    point.total_revenue_idr += invShopRevenue;
    point.rounding_nominal_idr += inv.rounding_nominal_idr;
    seriesMap.set(bucketKey, point);
  }

  const { categoryMap, topProductsMap } = buildCategoryAndTopProductAggregates(invoices);

  const revenueByCategory: RevenueByCategoryItem[] = [
    ...Array.from(categoryMap.entries()).map(([category_name, amount_idr]) => ({
      category_name,
      amount_idr,
    })),
    {
      category_name: 'Service Charge',
      amount_idr: totalServiceChargeIdr,
    },
    {
      category_name: 'Rounding Nominal',
      amount_idr: totalRoundingNominalIdr,
    },
  ];

  const revenueSeries: RevenueSeriesPoint[] = Array.from(seriesMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date_wib, vals]) => ({
      date_wib,
      total_revenue_idr: vals.total_revenue_idr,
      rounding_nominal_idr: vals.rounding_nominal_idr,
    }));

  const topProducts = Array.from(topProductsMap.values())
    .sort((a, b) => b.revenue_idr - a.revenue_idr || b.units_sold - a.units_sold)
    .slice(0, 5);

  return {
    range,
    date_from_wib: startWib,
    date_to_wib: dateToWib,
    total_revenue_idr: netShopRevenueIdr,
    net_shop_revenue_idr: netShopRevenueIdr,
    total_service_charge_idr: totalServiceChargeIdr,
    total_tax_11_idr: totalTax11Idr,
    total_rounding_nominal_idr: totalRoundingNominalIdr,
    total_unique_payment_code_idr: totalUniquePaymentCodeIdr,
    gross_collected_idr: grossCollectedIdr,
    service_charge_idr: currentServiceChargeIdr,
    total_products: productsCountRes.rows[0]?.cnt ?? 0,
    all_time_completed_orders: completedCountRes.rows[0]?.cnt ?? 0,
    revenue_series: revenueSeries,
    revenue_by_category: revenueByCategory,
    top_products: topProducts,
    recent_orders: recentOrders,
  };
}

export async function getSalesSummary(
  pool: Pool,
  rawQuery: unknown,
): Promise<SalesSummaryResponse> {
  const { period, reference_date, specific_date, date_from, date_to, payment_method, coupon_code } =
    parseSalesFilterInput(rawQuery, 'Invalid sales query parameters.');
  const todayWib = formatWibIsoDate(new Date());

  let effectivePeriod: SalesPeriod = period;
  let startWib: string;
  let endExclusiveWib: string;
  let dateFromWib: string;
  let dateToWib: string;

  if (specific_date) {
    effectivePeriod = 'CUSTOM';
    startWib = specific_date;
    endExclusiveWib = addDaysIso(specific_date, 1);
    dateFromWib = specific_date;
    dateToWib = specific_date;
  } else if (date_from || date_to) {
    const resolvedFrom = date_from ?? date_to ?? todayWib;
    const resolvedTo = date_to ?? date_from ?? todayWib;
    effectivePeriod = 'CUSTOM';
    startWib = resolvedFrom;
    endExclusiveWib = addDaysIso(resolvedTo, 1);
    dateFromWib = resolvedFrom;
    dateToWib = resolvedTo;
  } else if (period === 'CUSTOM') {
    const refWib = reference_date ?? todayWib;
    startWib = refWib;
    endExclusiveWib = addDaysIso(refWib, 1);
    dateFromWib = refWib;
    dateToWib = refWib;
  } else {
    const refWib = reference_date ?? todayWib;
    const bounds = computeWibSalesBounds(period, refWib);
    startWib = bounds.startWib;
    endExclusiveWib = bounds.endExclusiveWib;
    dateFromWib = bounds.dateFromWib;
    dateToWib = bounds.dateToWib;
  }

  const conditions: string[] = [
    `i.issued_at >= (($1::date)::timestamp AT TIME ZONE 'Asia/Jakarta')`,
    `i.issued_at < (($2::date)::timestamp AT TIME ZONE 'Asia/Jakarta')`,
  ];
  const values: unknown[] = [startWib, endExclusiveWib];
  let paramIdx = 3;

  if (payment_method !== 'ALL') {
    conditions.push(`i.payment_method = $${paramIdx++}`);
    values.push(payment_method);
  }

  if (coupon_code) {
    conditions.push(`UPPER(COALESCE(o.coupon_code_snapshot, '')) = $${paramIdx++}`);
    values.push(coupon_code);
  }

  const invoicesRes = await pool.query<InvoiceRow>(
    `SELECT i.id, i.order_id, i.invoice_number, i.receipt_lookup_code, i.customer_name,
            i.table_code, i.payment_method, i.subtotal_idr, i.discount_idr, i.service_charge_idr,
            i.net_product_sales_idr, i.tax_11_idr, i.rounding_nominal_idr, i.unique_payment_code_idr,
            i.final_total_idr, i.cash_received_idr, i.cash_change_idr,
            i.payment_reference, i.cashier_user_id,
            COALESCE(i.cashier_username_snapshot, su.username) AS cashier_username,
            i.items_snapshot_json, i.issued_at
     FROM invoices i
     LEFT JOIN staff_users su ON su.id = i.cashier_user_id
     LEFT JOIN orders o ON o.id = i.order_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY i.issued_at DESC`,
    values,
  );

  const invoices = invoicesRes.rows.map(mapInvoiceRow);

  let grossSubtotalIdr = 0;
  let totalDiscountIdr = 0;
  let netProductSalesIdr = 0;
  let totalServiceChargeIdr = 0;
  let totalTax11Idr = 0;
  let totalRoundingNominalIdr = 0;
  let totalUniquePaymentCodeIdr = 0;
  let grossCollectedIdr = 0;
  let qrTotalIdr = 0;
  let cashTotalIdr = 0;

  for (const inv of invoices) {
    grossSubtotalIdr += inv.subtotal_idr;
    totalDiscountIdr += inv.discount_idr;
    netProductSalesIdr += inv.net_product_sales_idr;
    totalServiceChargeIdr += inv.service_charge_idr;
    totalTax11Idr += inv.tax_11_idr;
    totalRoundingNominalIdr += inv.rounding_nominal_idr;
    totalUniquePaymentCodeIdr += inv.unique_payment_code_idr ?? 0;
    grossCollectedIdr += inv.final_total_idr;

    if (inv.payment_method === 'QR') {
      qrTotalIdr += inv.final_total_idr;
    } else {
      cashTotalIdr += inv.final_total_idr;
    }
  }

  const netShopRevenueIdr = netProductSalesIdr + totalServiceChargeIdr + totalRoundingNominalIdr;
  const { categoryMap } = buildCategoryAndTopProductAggregates(invoices);

  const revenueByCategory: RevenueByCategoryItem[] = [
    ...Array.from(categoryMap.entries()).map(([category_name, amount_idr]) => ({
      category_name,
      amount_idr,
    })),
    {
      category_name: 'Service Charge',
      amount_idr: totalServiceChargeIdr,
    },
    {
      category_name: 'Rounding Nominal',
      amount_idr: totalRoundingNominalIdr,
    },
  ];

  return {
    period: effectivePeriod,
    date_from_wib: dateFromWib,
    date_to_wib: dateToWib,
    invoice_count: invoices.length,
    gross_subtotal_idr: grossSubtotalIdr,
    total_discount_idr: totalDiscountIdr,
    net_product_sales_idr: netProductSalesIdr,
    total_service_charge_idr: totalServiceChargeIdr,
    total_rounding_nominal_idr: totalRoundingNominalIdr,
    net_shop_revenue_idr: netShopRevenueIdr,
    total_tax_11_idr: totalTax11Idr,
    total_unique_payment_code_idr: totalUniquePaymentCodeIdr,
    gross_collected_idr: grossCollectedIdr,
    total_revenue_idr: netShopRevenueIdr,
    payment_split: {
      qr_total_idr: qrTotalIdr,
      cash_total_idr: cashTotalIdr,
    },
    revenue_by_category: revenueByCategory,
    invoices,
  };
}

export async function exportSalesReport(
  pool: Pool,
  actor: StaffUserDto,
  rawBody: unknown,
): Promise<{
  buffer: Buffer;
  filename: string;
  contentType: string;
  exportLog: SalesExportLogDto;
}> {
  const {
    period,
    reference_date,
    specific_date,
    date_from,
    date_to,
    date_mode,
    format,
    payment_method,
    coupon_code,
  } = parseSalesFilterInput(rawBody, 'Invalid sales report export request.');

  const summary = await getSalesSummary(pool, {
    period,
    reference_date,
    specific_date,
    date_from,
    date_to,
    payment_method,
    coupon_code,
  });

  const exportedAt = new Date();
  const reportOpts = {
    exportedBy: actor.username,
    exportedAt,
    paymentMethodFilter: payment_method,
    couponCodeFilter: coupon_code ?? null,
  };

  const buffer =
    format === 'XLSX'
      ? await generateSalesReportXlsx(summary, reportOpts)
      : await generateSalesReportPdf(summary, reportOpts);

  const resolvedDateMode =
    date_mode ??
    (specific_date ? 'SPECIFIC_DATE' : date_from || date_to ? 'DATE_RANGE' : 'PERIOD');

  const filterSnapshot: Record<string, unknown> = {
    format,
    date_mode: resolvedDateMode,
    payment_method,
    date_from_wib: summary.date_from_wib,
    date_to_wib: summary.date_to_wib,
    ...(coupon_code ? { coupon_code } : {}),
  };

  const exportId = crypto.randomUUID();
  const actorFullName = actor.full_name?.trim() || actor.username;
  const insertRes = await pool.query<ExportLogRow>(
    `INSERT INTO sales_report_export_logs (
       id, actor_user_id, actor_username_snapshot, actor_full_name, period, filter_snapshot_json,
       invoice_count, total_revenue_idr, total_rounding_nominal_idr, exported_at
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)
     RETURNING id, actor_user_id, actor_full_name, period, filter_snapshot_json,
               invoice_count, total_revenue_idr, total_rounding_nominal_idr, exported_at`,
    [
      exportId,
      actor.id,
      actor.username,
      actorFullName,
      summary.period,
      JSON.stringify(filterSnapshot),
      summary.invoice_count,
      summary.total_revenue_idr,
      summary.total_rounding_nominal_idr,
      exportedAt.toISOString(),
    ],
  );

  const row = insertRes.rows[0]!;
  const exportLog: SalesExportLogDto = {
    id: row.id,
    actor_user_id: row.actor_user_id,
    actor_username: actor.username,
    actor_full_name: row.actor_full_name || actorFullName,
    period: row.period,
    filter_snapshot_json: row.filter_snapshot_json,
    invoice_count: row.invoice_count,
    total_revenue_idr: row.total_revenue_idr,
    total_rounding_nominal_idr: row.total_rounding_nominal_idr,
    exported_at:
      row.exported_at instanceof Date
        ? row.exported_at.toISOString()
        : new Date(row.exported_at).toISOString(),
  };

  const rangeSlug =
    summary.date_from_wib === summary.date_to_wib
      ? summary.date_from_wib
      : `${summary.date_from_wib}-to-${summary.date_to_wib}`;
  const ext = format === 'XLSX' ? 'xlsx' : 'pdf';
  const contentType =
    format === 'XLSX'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'application/pdf';
  const filename = `starsglu-sales-${rangeSlug}.${ext}`;
  return { buffer, filename, contentType, exportLog };
}

export async function exportSalesPdfReport(
  pool: Pool,
  actor: StaffUserDto,
  rawBody: unknown,
): Promise<{ buffer: Buffer; filename: string; exportLog: SalesExportLogDto }> {
  const result = await exportSalesReport(pool, actor, rawBody);
  return {
    buffer: result.buffer,
    filename: result.filename,
    exportLog: result.exportLog,
  };
}

const EXPORT_ACTOR_USERNAME_SQL = `COALESCE(l.actor_username_snapshot, su.username)`;
const EXPORT_ACTOR_FULL_NAME_SQL = `COALESCE(NULLIF(BTRIM(l.actor_full_name), ''), su.full_name, l.actor_username_snapshot, '')`;

export async function listSalesExportHistory(
  pool: Pool,
  rawQuery?: unknown,
): Promise<PaginatedSalesExportHistoryResponse> {
  const filter = parseAuditHistoryQuery(rawQuery);
  const values: unknown[] = [];
  const extra: string[] = [];
  if (filter.format !== 'ALL') {
    values.push(filter.format);
    extra.push(`l.filter_snapshot_json->>'format' = $${values.length}`);
  }
  const whereClause = buildAuditWhere(
    {
      timestamp: 'l.exported_at',
      actorUsername: EXPORT_ACTOR_USERNAME_SQL,
      actorFullName: EXPORT_ACTOR_FULL_NAME_SQL,
    },
    filter,
    values,
    extra,
  );

  const countRes = await pool.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM sales_report_export_logs l
     LEFT JOIN staff_users su ON su.id = l.actor_user_id ${whereClause}`,
    values,
  );
  const total = countRes.rows[0]?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / filter.pageSize));

  const limitParam = `$${values.length + 1}`;
  const offsetParam = `$${values.length + 2}`;
  const res = await pool.query<ExportLogRow>(
    `SELECT l.id, l.actor_user_id,
            ${EXPORT_ACTOR_USERNAME_SQL} AS actor_username,
            ${EXPORT_ACTOR_FULL_NAME_SQL} AS actor_full_name,
            l.period, l.filter_snapshot_json, l.invoice_count, l.total_revenue_idr,
            l.total_rounding_nominal_idr, l.exported_at
     FROM sales_report_export_logs l
     LEFT JOIN staff_users su ON su.id = l.actor_user_id
     ${whereClause}
     ORDER BY l.exported_at DESC, l.id DESC
     LIMIT ${limitParam} OFFSET ${offsetParam}`,
    [...values, filter.pageSize, filter.offset],
  );

  const items: SalesExportLogDto[] = res.rows.map((row) => ({
    id: row.id,
    actor_user_id: row.actor_user_id,
    ...(row.actor_username ? { actor_username: row.actor_username } : {}),
    actor_full_name: row.actor_full_name,
    period: row.period,
    filter_snapshot_json: row.filter_snapshot_json,
    invoice_count: row.invoice_count,
    total_revenue_idr: row.total_revenue_idr,
    total_rounding_nominal_idr: row.total_rounding_nominal_idr,
    exported_at:
      row.exported_at instanceof Date
        ? row.exported_at.toISOString()
        : new Date(row.exported_at).toISOString(),
  }));

  return {
    items,
    page: filter.page,
    page_size: filter.pageSize,
    total,
    total_pages: totalPages,
  };
}
