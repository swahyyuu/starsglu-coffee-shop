import PDFDocument from 'pdfkit';
import {
  formatIdr,
  formatWibDateTime,
  type SalesSummaryResponse,
} from '@starsglu/contracts';

export interface SalesPdfOptions {
  exportedBy: string;
  exportedAt: Date;
  paymentMethodFilter: string;
  couponCodeFilter: string | null;
}

interface TableColumn {
  label: string;
  width: number;
  align?: 'left' | 'right';
}

interface TableRowStyle {
  bold?: boolean;
  fill?: string;
}

function drawBorderedTable(
  doc: PDFKit.PDFDocument,
  startX: number,
  columns: readonly TableColumn[],
  rows: ReadonlyArray<{ cells: readonly string[]; style?: TableRowStyle }>,
  emptyMessage?: string,
): void {
  const totalWidth = columns.reduce((sum, c) => sum + c.width, 0);
  const bottomLimit = doc.page.height - 48;
  const headerHeight = 22;

  const drawHeader = () => {
    const y = doc.y;
    doc.save();
    doc.rect(startX, y, totalWidth, headerHeight).fillAndStroke('#EEF2F3', '#0F282F');
    let x = startX;
    doc.fillColor('#0F282F').font('Helvetica-Bold').fontSize(8.5);
    for (const col of columns) {
      if (x > startX) {
        doc
          .strokeColor('#B8C6CB')
          .lineWidth(0.5)
          .moveTo(x, y)
          .lineTo(x, y + headerHeight)
          .stroke();
      }
      doc.text(col.label, x + 6, y + 6, {
        width: col.width - 12,
        align: col.align ?? 'left',
        lineBreak: false,
      });
      x += col.width;
    }
    doc.restore();
    doc.y = y + headerHeight;
  };

  if (doc.y + headerHeight + 24 > bottomLimit) {
    doc.addPage();
  }
  drawHeader();

  if (rows.length === 0) {
    const y = doc.y;
    const rowHeight = 24;
    doc.save();
    doc.rect(startX, y, totalWidth, rowHeight).strokeColor('#D2DCE0').lineWidth(0.6).stroke();
    doc
      .fillColor('#4A5D63')
      .font('Helvetica')
      .fontSize(8.5)
      .text(emptyMessage ?? 'No records matched the selected filter.', startX + 8, y + 7, {
        width: totalWidth - 16,
      });
    doc.restore();
    doc.y = y + rowHeight;
    return;
  }

  for (const row of rows) {
    doc.font(row.style?.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
    let maxTextHeight = 12;
    for (let i = 0; i < columns.length; i += 1) {
      const col = columns[i]!;
      const cellText = row.cells[i] ?? '';
      const h = doc.heightOfString(cellText, { width: col.width - 12 });
      if (h > maxTextHeight) maxTextHeight = h;
    }
    const rowHeight = Math.max(20, Math.ceil(maxTextHeight) + 10);

    if (doc.y + rowHeight > bottomLimit) {
      doc.addPage();
      drawHeader();
    }

    const y = doc.y;
    doc.save();
    if (row.style?.fill) {
      doc.rect(startX, y, totalWidth, rowHeight).fillAndStroke(row.style.fill, '#B8C6CB');
    } else {
      doc.rect(startX, y, totalWidth, rowHeight).strokeColor('#D2DCE0').lineWidth(0.6).stroke();
    }

    let x = startX;
    doc
      .fillColor('#0F282F')
      .font(row.style?.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(8.5);
    for (let i = 0; i < columns.length; i += 1) {
      const col = columns[i]!;
      if (x > startX) {
        doc
          .strokeColor('#D2DCE0')
          .lineWidth(0.5)
          .moveTo(x, y)
          .lineTo(x, y + rowHeight)
          .stroke();
      }
      doc.text(row.cells[i] ?? '', x + 6, y + 5, {
        width: col.width - 12,
        align: col.align ?? 'left',
      });
      x += col.width;
    }
    doc.restore();
    doc.y = y + rowHeight;
  }
}

/**
 * Renders an in-memory tabular PDF sales report (no local disk writes) with bordered tables
 * for Financial Summary & Tax Reconciliation, Payment Method Breakdown, Product Performance,
 * and Itemized Orders.
 */
export function generateSalesReportPdf(
  summary: SalesSummaryResponse,
  options: SalesPdfOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 44,
      info: {
        Title: `StarsGlu Cafe Sales Report (${summary.date_from_wib} to ${summary.date_to_wib})`,
        Author: 'StarsGlu Cafe Back-Office',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (err) => reject(err));

    const left = 44;
    const width = doc.page.width - 88; // 507pt on A4

    const drawSectionHeading = (title: string) => {
      if (doc.y + 44 > doc.page.height - 48) {
        doc.addPage();
      }
      doc.fillColor('#0F282F').font('Helvetica-Bold').fontSize(11).text(title, left, doc.y);
      doc.moveDown(0.3);
    };

    // Title Header
    doc
      .fillColor('#0F282F')
      .font('Helvetica-Bold')
      .fontSize(17)
      .text('STARSGLU CAFE — SALES REPORT', left, doc.y);
    doc.moveDown(0.25);
    doc
      .fillColor('#4A5D63')
      .font('Helvetica')
      .fontSize(9.5)
      .text(
        `Period: ${summary.period} (${summary.date_from_wib} to ${summary.date_to_wib} WIB)  |  Settled Invoices: ${summary.invoice_count}`,
      )
      .text(
        `Generated: ${formatWibDateTime(options.exportedAt)}  |  Exported By: ${options.exportedBy}`,
      )
      .text(
        `Filters: Payment = ${options.paymentMethodFilter}${options.couponCodeFilter ? `, Coupon = ${options.couponCodeFilter}` : ''}`,
      );
    doc.moveDown(0.65);

    // 1. Financial Summary & Tax Reconciliation Table
    drawSectionHeading('1. Financial Summary & 11% PB1 Tax Reconciliation');
    const summaryCols: TableColumn[] = [
      { label: 'Line Item', width: Math.round(width * 0.65), align: 'left' },
      { label: 'Amount (IDR)', width: width - Math.round(width * 0.65), align: 'right' },
    ];
    const summaryRows: Array<{ cells: string[]; style?: TableRowStyle }> = [
      { cells: ['Gross Product Subtotal', formatIdr(summary.gross_subtotal_idr)] },
      { cells: ['Discounts Applied', `-${formatIdr(summary.total_discount_idr)}`] },
      { cells: ['Net Product Sales', formatIdr(summary.net_product_sales_idr)] },
      { cells: ['Service Charge Revenue', formatIdr(summary.total_service_charge_idr)] },
      {
        cells: [
          'Rounding Nominal (Cash Dibuletin)',
          formatIdr(summary.total_rounding_nominal_idr),
        ],
      },
      {
        cells: ['Net Shop Revenue (Excl. 11% PB1 Tax)', formatIdr(summary.net_shop_revenue_idr)],
        style: { bold: true, fill: '#E8FBFB' },
      },
      {
        cells: ['Government Tax Payable (11% PB1 Collected)', formatIdr(summary.total_tax_11_idr)],
        style: { bold: true, fill: '#FFF7E6' },
      },
      {
        cells: [
          'QRIS Unique Payment Codes (Separated from Revenue & Tax)',
          formatIdr(summary.total_unique_payment_code_idr ?? 0),
        ],
      },
      {
        cells: ['Gross Collected (Cash + QRIS Drawer)', formatIdr(summary.gross_collected_idr)],
        style: { bold: true, fill: '#EEF2F3' },
      },
    ];
    drawBorderedTable(doc, left, summaryCols, summaryRows);
    doc.moveDown(0.75);

    // 2. Payment Method Breakdown Table
    drawSectionHeading('2. Payment Method Breakdown');
    const qrInvoices = summary.invoices.filter((i) => i.payment_method === 'QR');
    const cashInvoices = summary.invoices.filter((i) => i.payment_method === 'CASH');
    const totalCollected = summary.gross_collected_idr;
    const shareText = (amt: number) =>
      totalCollected > 0 ? `${Math.round((amt / totalCollected) * 100)}%` : '0%';

    const paymentCols: TableColumn[] = [
      { label: 'Payment Channel', width: 205, align: 'left' },
      { label: 'Invoices', width: 72, align: 'right' },
      { label: 'Collected (IDR)', width: 150, align: 'right' },
      { label: 'Share', width: width - 427, align: 'right' },
    ];
    const paymentRows: Array<{ cells: string[]; style?: TableRowStyle }> = [
      {
        cells: [
          `Static QRIS (QR, incl. ${formatIdr(summary.total_unique_payment_code_idr ?? 0)} unique codes)`,
          String(qrInvoices.length),
          formatIdr(summary.payment_split.qr_total_idr),
          shareText(summary.payment_split.qr_total_idr),
        ],
      },
      {
        cells: [
          `Cash Counter (incl. ${formatIdr(summary.total_rounding_nominal_idr)} Dibuletin)`,
          String(cashInvoices.length),
          formatIdr(summary.payment_split.cash_total_idr),
          shareText(summary.payment_split.cash_total_idr),
        ],
      },
      {
        cells: [
          'Total Drawer Collected',
          String(summary.invoice_count),
          formatIdr(summary.gross_collected_idr),
          '100%',
        ],
        style: { bold: true, fill: '#EEF2F3' },
      },
    ];
    drawBorderedTable(doc, left, paymentCols, paymentRows);
    doc.moveDown(0.75);

    // 3. Product Performance Table
    drawSectionHeading('3. Product Performance Breakdown');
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

    const prodCols: TableColumn[] = [
      { label: 'Product', width: 205, align: 'left' },
      { label: 'Category', width: 105, align: 'left' },
      { label: 'Units Sold', width: 72, align: 'right' },
      { label: 'Gross Sales (IDR)', width: width - 382, align: 'right' },
    ];
    const prodRows = sortedProducts.map((p) => ({
      cells: [p.name, p.category, String(p.units), formatIdr(p.grossIdr)],
    }));
    drawBorderedTable(
      doc,
      left,
      prodCols,
      prodRows,
      'No product line items matched the selected WIB date filter.',
    );
    doc.moveDown(0.75);

    // 4. Itemized Orders Table
    drawSectionHeading(`4. Itemized Settled Orders (${summary.invoices.length})`);
    const orderCols: TableColumn[] = [
      { label: 'Invoice #', width: 106, align: 'left' },
      { label: 'Code', width: 64, align: 'left' },
      { label: 'Customer', width: 78, align: 'left' },
      { label: 'Items', width: 112, align: 'left' },
      { label: 'Method', width: 42, align: 'left' },
      { label: 'Total (IDR)', width: width - 402, align: 'right' },
    ];
    const orderRows = summary.invoices.map((inv) => {
      const itemsText = inv.items_snapshot_json
        .map((item) => `${item.quantity}x ${item.product_name_snapshot}`)
        .join(', ');
      return {
        cells: [
          inv.invoice_number,
          inv.receipt_lookup_code,
          inv.customer_name.slice(0, 18),
          itemsText || '-',
          inv.payment_method,
          formatIdr(inv.final_total_idr),
        ],
      };
    });
    drawBorderedTable(
      doc,
      left,
      orderCols,
      orderRows,
      'No settled invoices matched the selected WIB date filter.',
    );

    doc.end();
  });
}
