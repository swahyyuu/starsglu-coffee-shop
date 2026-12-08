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

/**
 * Renders an in-memory PDF sales report (no local disk writes) matching
 * exact on-screen integer IDR figures including standalone + categorized Rounding Nominal.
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
        Title: `StarsGlu Cafe Sales Report (${summary.period})`,
        Author: 'StarsGlu Cafe Back-Office',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (err) => reject(err));

    const left = 44;
    const right = doc.page.width - 44;
    const width = right - left;

    const ensureSpace = (neededHeight: number) => {
      if (doc.y + neededHeight > doc.page.height - 52) {
        doc.addPage();
      }
    };

    const drawDivider = () => {
      doc
        .strokeColor('#D2DCE0')
        .lineWidth(0.75)
        .moveTo(left, doc.y)
        .lineTo(right, doc.y)
        .stroke();
      doc.moveDown(0.5);
    };

    // Header
    doc
      .fillColor('#0F282F')
      .font('Helvetica-Bold')
      .fontSize(18)
      .text('STARSGLU CAFE — SALES REPORT', left, doc.y);
    doc.moveDown(0.25);
    doc
      .fillColor('#4A5D63')
      .font('Helvetica')
      .fontSize(10)
      .text(
        `Period: ${summary.period} (${summary.date_from_wib} to ${summary.date_to_wib} WIB)  |  Invoices: ${summary.invoice_count}`,
      )
      .text(
        `Generated: ${formatWibDateTime(options.exportedAt)}  |  Exported By: ${options.exportedBy}`,
      )
      .text(
        `Filters: Payment = ${options.paymentMethodFilter}${options.couponCodeFilter ? `, Coupon = ${options.couponCodeFilter}` : ''}`,
      );
    doc.moveDown(0.6);
    drawDivider();

    // KPI Summary — Net Shop Revenue (Excl. 11% PB1 Tax)
    doc
      .fillColor('#0F282F')
      .font('Helvetica-Bold')
      .fontSize(12)
      .text('Net Shop Revenue Summary (Integer IDR, Excl. 11% PB1 Tax)');
    doc.moveDown(0.35);

    const kpiRows: Array<[string, string, boolean?]> = [
      ['Gross Product Subtotal', formatIdr(summary.gross_subtotal_idr)],
      ['Discounts Applied', `-${formatIdr(summary.total_discount_idr)}`],
      ['Net Product Sales', formatIdr(summary.net_product_sales_idr)],
      ['Service Charge', formatIdr(summary.total_service_charge_idr)],
      ['Rounding Nominal (Dibuletin)', formatIdr(summary.total_rounding_nominal_idr)],
      ['Net Shop Revenue', formatIdr(summary.net_shop_revenue_idr), true],
    ];

    for (const [label, value, bold] of kpiRows) {
      const y = doc.y;
      doc
        .fillColor('#0F282F')
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(bold ? 11 : 10)
        .text(label, left, y, { width: width * 0.6 })
        .text(value, left + width * 0.6, y, { width: width * 0.4, align: 'right' });
      doc.moveDown(0.3);
    }

    doc.moveDown(0.35);
    doc
      .fillColor('#0F282F')
      .font('Helvetica-Bold')
      .fontSize(11)
      .text('Government Tax Payable (11% PB1) & Drawer Reconciliation');
    doc.moveDown(0.25);

    const taxRows: Array<[string, string, boolean?]> = [
      ['Government Tax Payable — 11% PB1', formatIdr(summary.total_tax_11_idr)],
      ['Gross Collected (Cash + QRIS Drawer)', formatIdr(summary.gross_collected_idr), true],
    ];

    for (const [label, value, bold] of taxRows) {
      const y = doc.y;
      doc
        .fillColor('#0F282F')
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(bold ? 10.5 : 10)
        .text(label, left, y, { width: width * 0.6 })
        .text(value, left + width * 0.6, y, { width: width * 0.4, align: 'right' });
      doc.moveDown(0.3);
    }

    doc.moveDown(0.4);
    drawDivider();

    // Revenue Category Summary + Payment Split
    ensureSpace(140);
    doc
      .fillColor('#0F282F')
      .font('Helvetica-Bold')
      .fontSize(12)
      .text('Revenue Category Breakdown (incl. Service Charge & Rounding Nominal)');
    doc.moveDown(0.35);

    for (const cat of summary.revenue_by_category) {
      ensureSpace(20);
      const y = doc.y;
      const isSpecial =
        cat.category_name === 'Rounding Nominal' || cat.category_name === 'Service Charge';
      doc
        .fillColor('#0F282F')
        .font(isSpecial ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(10)
        .text(cat.category_name, left, y, { width: width * 0.65 })
        .text(formatIdr(cat.amount_idr), left + width * 0.65, y, {
          width: width * 0.35,
          align: 'right',
        });
      doc.moveDown(0.25);
    }

    doc.moveDown(0.35);
    doc
      .fillColor('#0F282F')
      .font('Helvetica-Bold')
      .fontSize(11)
      .text('Payment Channel Split');
    doc.moveDown(0.25);
    doc
      .font('Helvetica')
      .fontSize(10)
      .text(`Static QRIS (QR): ${formatIdr(summary.payment_split.qr_total_idr)}`)
      .text(
        `Cash Counter (incl. ${formatIdr(summary.total_rounding_nominal_idr)} Dibuletin): ${formatIdr(summary.payment_split.cash_total_idr)}`,
      );

    doc.moveDown(0.5);
    drawDivider();

    // Invoice Table
    ensureSpace(60);
    doc
      .fillColor('#0F282F')
      .font('Helvetica-Bold')
      .fontSize(12)
      .text(`Settled Invoices (${summary.invoices.length})`);
    doc.moveDown(0.35);

    if (summary.invoices.length === 0) {
      doc
        .fillColor('#4A5D63')
        .font('Helvetica')
        .fontSize(10)
        .text('No settled invoices matched the selected WIB period and filters.');
    } else {
      const colWidths = [122, 86, 80, 44, 72, 103]; // Total = 507 (matches A4 width ~ 507)
      const renderTableHeader = () => {
        const y = doc.y;
        doc.fillColor('#4A5D63').font('Helvetica-Bold').fontSize(8.5);
        doc.text('Invoice #', left, y, { width: colWidths[0] });
        doc.text('Receipt ID', left + colWidths[0]!, y, { width: colWidths[1] });
        doc.text('Customer', left + colWidths[0]! + colWidths[1]!, y, { width: colWidths[2] });
        doc.text('Method', left + colWidths[0]! + colWidths[1]! + colWidths[2]!, y, {
          width: colWidths[3],
        });
        doc.text(
          'Rounding',
          left + colWidths[0]! + colWidths[1]! + colWidths[2]! + colWidths[3]!,
          y,
          { width: colWidths[4], align: 'right' },
        );
        doc.text(
          'Total',
          left + colWidths[0]! + colWidths[1]! + colWidths[2]! + colWidths[3]! + colWidths[4]!,
          y,
          { width: colWidths[5], align: 'right' },
        );
        doc.moveDown(0.45);
        drawDivider();
      };

      renderTableHeader();

      for (const inv of summary.invoices) {
        if (doc.y > doc.page.height - 60) {
          doc.addPage();
          renderTableHeader();
        }
        const y = doc.y;
        doc.fillColor('#0F282F').font('Helvetica').fontSize(8.5);
        doc.text(inv.invoice_number, left, y, { width: colWidths[0] });
        doc.text(inv.receipt_lookup_code, left + colWidths[0]!, y, { width: colWidths[1] });
        doc.text(inv.customer_name.slice(0, 16), left + colWidths[0]! + colWidths[1]!, y, {
          width: colWidths[2],
        });
        doc.text(inv.payment_method, left + colWidths[0]! + colWidths[1]! + colWidths[2]!, y, {
          width: colWidths[3],
        });
        doc.text(
          formatIdr(inv.rounding_nominal_idr),
          left + colWidths[0]! + colWidths[1]! + colWidths[2]! + colWidths[3]!,
          y,
          { width: colWidths[4], align: 'right' },
        );
        doc.text(
          formatIdr(inv.final_total_idr),
          left + colWidths[0]! + colWidths[1]! + colWidths[2]! + colWidths[3]! + colWidths[4]!,
          y,
          { width: colWidths[5], align: 'right' },
        );
        doc.moveDown(0.4);
      }
    }

    doc.end();
  });
}
