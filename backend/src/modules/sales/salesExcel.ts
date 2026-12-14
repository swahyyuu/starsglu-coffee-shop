import writeXlsxFile, { type Row, type Sheet } from 'write-excel-file/node';
import { formatWibDateTime, type SalesSummaryResponse } from '@starsglu/contracts';

export interface SalesExcelOptions {
  exportedBy: string;
  exportedAt: Date;
  paymentMethodFilter: string;
  couponCodeFilter: string | null;
}

const HEADER_STYLE = {
  fontWeight: 'bold' as const,
  backgroundColor: '#0F282F',
  textColor: '#FFFFFF',
  borderColor: '#0F282F',
  borderStyle: 'thin' as const,
};

const TOTAL_STYLE = {
  fontWeight: 'bold' as const,
  backgroundColor: '#EEF2F3',
  borderColor: '#B8C6CB',
  borderStyle: 'thin' as const,
};

const CELL_BORDER = {
  borderColor: '#D2DCE0',
  borderStyle: 'thin' as const,
};

const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

/** Escapes leading spreadsheet formula triggers so exported text stays inert across CSV/XLSX converters. */
export function sanitizeSpreadsheetCell(value: string): string {
  const trimmed = value.trim();
  if (FORMULA_PREFIX_REGEX.test(value) || FORMULA_PREFIX_REGEX.test(trimmed)) {
    return `'${value}`;
  }
  return value;
}

export async function generateSalesReportXlsx(
  summary: SalesSummaryResponse,
  options: SalesExcelOptions,
): Promise<Buffer> {
  // Sheet 1: Summary
  const summaryRows: Row[] = [
    [{ value: 'STARSGLU CAFE — SALES REPORT SUMMARY', fontWeight: 'bold', fontSize: 14 }],
    [{ value: `WIB Date Range: ${summary.date_from_wib} to ${summary.date_to_wib}` }],
    [{ value: `Exported By: ${options.exportedBy}` }],
    [{ value: `Generated At (WIB): ${formatWibDateTime(options.exportedAt)}` }],
    [
      {
        value: `Filters: Payment = ${options.paymentMethodFilter}${options.couponCodeFilter ? `, Coupon = ${options.couponCodeFilter}` : ''}`,
      },
    ],
    [],
    [{ value: 'Metric', ...HEADER_STYLE }, { value: 'Amount (IDR)', ...HEADER_STYLE, align: 'right' }],
    [{ value: 'Settled Invoices', ...CELL_BORDER }, { value: summary.invoice_count, type: Number, ...CELL_BORDER }],
    [{ value: 'Gross Product Subtotal', ...CELL_BORDER }, { value: summary.gross_subtotal_idr, type: Number, ...CELL_BORDER }],
    [{ value: 'Discounts Applied', ...CELL_BORDER }, { value: -summary.total_discount_idr, type: Number, ...CELL_BORDER }],
    [{ value: 'Net Product Sales', ...CELL_BORDER }, { value: summary.net_product_sales_idr, type: Number, ...CELL_BORDER }],
    [{ value: 'Service Charge Revenue', ...CELL_BORDER }, { value: summary.total_service_charge_idr, type: Number, ...CELL_BORDER }],
    [{ value: 'Rounding Nominal (Cash Dibuletin)', ...CELL_BORDER }, { value: summary.total_rounding_nominal_idr, type: Number, ...CELL_BORDER }],
    [{ value: 'Net Shop Revenue (Excl. 11% PB1 Tax)', ...TOTAL_STYLE }, { value: summary.net_shop_revenue_idr, type: Number, ...TOTAL_STYLE }],
    [{ value: 'Government Tax Payable (11% PB1)', ...TOTAL_STYLE }, { value: summary.total_tax_11_idr, type: Number, ...TOTAL_STYLE }],
    [{ value: 'QRIS Unique Payment Codes (Separated)', ...CELL_BORDER }, { value: summary.total_unique_payment_code_idr ?? 0, type: Number, ...CELL_BORDER }],
    [{ value: 'Gross Collected (Drawer Total)', ...TOTAL_STYLE }, { value: summary.gross_collected_idr, type: Number, ...TOTAL_STYLE }],
    [],
    [{ value: 'Payment Channel', ...HEADER_STYLE }, { value: 'Amount (IDR)', ...HEADER_STYLE, align: 'right' }],
    [{ value: 'Static QRIS (QR, incl. unique codes)', ...CELL_BORDER }, { value: summary.payment_split.qr_total_idr, type: Number, ...CELL_BORDER }],
    [{ value: 'Cash Counter (incl. Dibuletin)', ...CELL_BORDER }, { value: summary.payment_split.cash_total_idr, type: Number, ...CELL_BORDER }],
    [],
    [{ value: 'Revenue Category', ...HEADER_STYLE }, { value: 'Amount (IDR)', ...HEADER_STYLE, align: 'right' }],
    ...summary.revenue_by_category.map((cat) => [
      { value: sanitizeSpreadsheetCell(cat.category_name), ...CELL_BORDER },
      { value: cat.amount_idr, type: Number, ...CELL_BORDER },
    ]),
  ];

  // Sheet 2: Orders
  const orderRows: Row[] = [
    [
      { value: 'Invoice Number', ...HEADER_STYLE },
      { value: 'Order Code', ...HEADER_STYLE },
      { value: 'Issued At (WIB)', ...HEADER_STYLE },
      { value: 'Customer', ...HEADER_STYLE },
      { value: 'Table / Dest', ...HEADER_STYLE },
      { value: 'Method', ...HEADER_STYLE },
      { value: 'Subtotal (IDR)', ...HEADER_STYLE, align: 'right' },
      { value: 'Discount (IDR)', ...HEADER_STYLE, align: 'right' },
      { value: 'Service Charge (IDR)', ...HEADER_STYLE, align: 'right' },
      { value: '11% PB1 Tax (IDR)', ...HEADER_STYLE, align: 'right' },
      { value: 'Rounding Nominal (IDR)', ...HEADER_STYLE, align: 'right' },
      { value: 'QRIS Unique Code (IDR)', ...HEADER_STYLE, align: 'right' },
      { value: 'Final Total (IDR)', ...HEADER_STYLE, align: 'right' },
      { value: 'Items', ...HEADER_STYLE },
    ],
    ...summary.invoices.map((inv) => [
      { value: inv.invoice_number, ...CELL_BORDER },
      { value: inv.receipt_lookup_code, ...CELL_BORDER },
      { value: formatWibDateTime(inv.issued_at), ...CELL_BORDER },
      { value: sanitizeSpreadsheetCell(inv.customer_name), ...CELL_BORDER },
      { value: sanitizeSpreadsheetCell(inv.table_code), ...CELL_BORDER },
      { value: inv.payment_method, ...CELL_BORDER },
      { value: inv.subtotal_idr, type: Number, ...CELL_BORDER },
      { value: inv.discount_idr, type: Number, ...CELL_BORDER },
      { value: inv.service_charge_idr, type: Number, ...CELL_BORDER },
      { value: inv.tax_11_idr, type: Number, ...CELL_BORDER },
      { value: inv.rounding_nominal_idr, type: Number, ...CELL_BORDER },
      { value: inv.unique_payment_code_idr ?? 0, type: Number, ...CELL_BORDER },
      { value: inv.final_total_idr, type: Number, ...CELL_BORDER },
      {
        value: sanitizeSpreadsheetCell(
          inv.items_snapshot_json
            .map((item) => `${item.quantity}x ${item.product_name_snapshot}`)
            .join(', '),
        ),
        ...CELL_BORDER,
      },
    ]),
  ];

  // Sheet 3: Product Breakdown
  const productStats = new Map<
    string,
    { name: string; category: string; units: number; grossIdr: number }
  >();
  for (const inv of summary.invoices) {
    for (const item of inv.items_snapshot_json) {
      const current = productStats.get(item.product_id) ?? {
        name: item.product_name_snapshot,
        category: item.category_name_snapshot,
        units: 0,
        grossIdr: 0,
      };
      current.units += item.quantity;
      current.grossIdr += item.line_subtotal_idr;
      productStats.set(item.product_id, current);
    }
  }
  const sortedProducts = Array.from(productStats.values()).sort(
    (a, b) => b.grossIdr - a.grossIdr || b.units - a.units,
  );
  const totalUnits = sortedProducts.reduce((sum, p) => sum + p.units, 0);
  const totalGross = sortedProducts.reduce((sum, p) => sum + p.grossIdr, 0);

  const productRows: Row[] = [
    [
      { value: 'Product Name', ...HEADER_STYLE },
      { value: 'Category', ...HEADER_STYLE },
      { value: 'Units Sold', ...HEADER_STYLE, align: 'right' },
      { value: 'Gross Sales (IDR)', ...HEADER_STYLE, align: 'right' },
    ],
    ...sortedProducts.map((p) => [
      { value: sanitizeSpreadsheetCell(p.name), ...CELL_BORDER },
      { value: sanitizeSpreadsheetCell(p.category), ...CELL_BORDER },
      { value: p.units, type: Number, ...CELL_BORDER },
      { value: p.grossIdr, type: Number, ...CELL_BORDER },
    ]),
    [
      { value: 'Total', ...TOTAL_STYLE },
      { value: '', ...TOTAL_STYLE },
      { value: totalUnits, type: Number, ...TOTAL_STYLE },
      { value: totalGross, type: Number, ...TOTAL_STYLE },
    ],
  ];

  const sheets: Sheet<unknown>[] = [
    {
      sheet: 'Summary',
      data: summaryRows,
      columns: [{ width: 38 }, { width: 22 }],
    },
    {
      sheet: 'Orders',
      data: orderRows,
      columns: [
        { width: 24 },
        { width: 14 },
        { width: 22 },
        { width: 20 },
        { width: 14 },
        { width: 10 },
        { width: 16 },
        { width: 16 },
        { width: 18 },
        { width: 18 },
        { width: 20 },
        { width: 20 },
        { width: 18 },
        { width: 42 },
      ],
    },
    {
      sheet: 'Product Breakdown',
      data: productRows,
      columns: [{ width: 30 }, { width: 18 }, { width: 14 }, { width: 20 }],
    },
  ];

  return writeXlsxFile(sheets).toBuffer();
}
