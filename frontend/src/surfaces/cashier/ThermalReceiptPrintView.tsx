import { useState } from 'react';
import { Printer } from 'lucide-react';
import { formatIdr, formatWibDateTime, type InvoiceDto } from '@starsglu/contracts';
import { Button, Modal } from '../../shared/components';

export type ThermalPaperWidth = '80mm' | '58mm';

export interface ThermalReceiptPrintViewProps {
  open: boolean;
  invoice: InvoiceDto | null;
  onClose: () => void;
}

export function ThermalReceiptPrintView({
  open,
  invoice,
  onClose,
}: ThermalReceiptPrintViewProps) {
  const [paperWidth, setPaperWidth] = useState<ThermalPaperWidth>('80mm');

  const handlePrint = () => {
    window.print();
  };

  return (
    <Modal
      open={open && Boolean(invoice)}
      onClose={onClose}
      title="Thermal Receipt Preview"
      description="Monochrome 80mm / 58mm thermal print layout with customer check-order ID."
      maxWidthClass="max-w-[520px]"
      footer={
        <div className="no-print w-full flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Thermal paper width"
            className="inline-flex items-center rounded-md bg-surface-subtle p-1 gap-1"
          >
            {(['80mm', '58mm'] as const).map((width) => (
              <button
                key={width}
                type="button"
                aria-pressed={paperWidth === width}
                onClick={() => setPaperWidth(width)}
                className={[
                  'px-2.5 py-1 rounded-sm text-xs font-semibold tabular-nums transition-colors duration-150 cursor-pointer',
                  paperWidth === width
                    ? 'bg-storm-green text-text-inverse'
                    : 'text-text-secondary hover:text-text-primary',
                ].join(' ')}
              >
                {width}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            <Button
              variant="highlight"
              onClick={handlePrint}
              leftIcon={<Printer className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />}
            >
              Print Receipt
            </Button>
          </div>
        </div>
      }
    >
      {invoice ? (
        <div className="flex justify-center bg-surface-subtle p-4 rounded-md">
          <div
            data-testid="thermal-receipt"
            data-paper-width={paperWidth}
            className={[
              'thermal-receipt bg-white text-[#000000] border border-border-strong rounded-sm p-4 font-mono text-[11px] leading-[1.35] tabular-nums shadow-sm w-full',
              paperWidth === '58mm'
                ? 'thermal-receipt--58mm max-w-[220px] text-[10px]'
                : 'max-w-[302px]',
            ].join(' ')}
          >
            <div className="text-center">
              <p className="text-sm font-bold tracking-wider uppercase">STARSGLU CAFE</p>
              <p className="text-[10px] uppercase tracking-wide mt-0.5">
                In-Store Order Receipt
              </p>
            </div>

            <div className="thermal-receipt-lookup-box border-[1.5px] border-[#000000] px-2 py-1.5 my-2.5 text-center">
              <p className="text-[10px] uppercase">Check Order ID</p>
              <p className="text-sm font-bold tracking-wider mt-0.5">
                {invoice.receipt_lookup_code}
              </p>
              <p className="text-[9px] mt-0.5">Track status at /check-order</p>
            </div>

            <hr className="thermal-receipt-divider border-0 border-t border-dashed border-[#000000] my-2" />

            <dl className="space-y-0.5 text-[10px]">
              <div className="flex justify-between gap-2">
                <dt>Invoice</dt>
                <dd className="font-semibold text-right">{invoice.invoice_number}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Date</dt>
                <dd className="text-right">{formatWibDateTime(invoice.issued_at)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Cashier</dt>
                <dd className="text-right">{invoice.cashier_username ?? 'staff'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Customer</dt>
                <dd className="font-semibold text-right">{invoice.customer_name}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Table</dt>
                <dd className="font-semibold text-right">{invoice.table_code}</dd>
              </div>
            </dl>

            <hr className="thermal-receipt-divider border-0 border-t border-dashed border-[#000000] my-2" />

            <div className="space-y-1.5">
              {invoice.items_snapshot_json.map((item) => (
                <div key={item.id}>
                  <div className="flex justify-between gap-2 font-semibold">
                    <span>
                      {item.quantity}x {item.product_name_snapshot}
                    </span>
                    <span className="shrink-0">{formatIdr(item.line_subtotal_idr)}</span>
                  </div>
                  {item.options_snapshot_json.length > 0 ? (
                    <p className="pl-3 text-[10px]">
                      {item.options_snapshot_json.map((opt) => opt.option_name).join(', ')}
                    </p>
                  ) : null}
                  {item.optional_request ? (
                    <p className="pl-3 text-[10px]">Note: {item.optional_request}</p>
                  ) : null}
                </div>
              ))}
            </div>

            <hr className="thermal-receipt-divider border-0 border-t border-dashed border-[#000000] my-2" />

            <dl className="space-y-0.5">
              <div className="flex justify-between gap-2">
                <dt>Subtotal</dt>
                <dd>{formatIdr(invoice.subtotal_idr)}</dd>
              </div>
              {invoice.discount_idr > 0 ? (
                <div className="flex justify-between gap-2">
                  <dt>Discount</dt>
                  <dd>-{formatIdr(invoice.discount_idr)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-2">
                <dt>Service Charge</dt>
                <dd>{formatIdr(invoice.service_charge_idr)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Tax 11%</dt>
                <dd>{formatIdr(invoice.tax_11_idr)}</dd>
              </div>
              {invoice.rounding_nominal_idr > 0 ? (
                <div className="flex justify-between gap-2">
                  <dt>Pembulatan (Dibuletin)</dt>
                  <dd>+{formatIdr(invoice.rounding_nominal_idr)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-2 text-xs font-bold pt-1 border-t border-dashed border-[#000000]">
                <dt>TOTAL</dt>
                <dd>{formatIdr(invoice.final_total_idr)}</dd>
              </div>
            </dl>

            <hr className="thermal-receipt-divider border-0 border-t border-dashed border-[#000000] my-2" />

            {invoice.payment_method === 'CASH' ? (
              <dl className="space-y-0.5 text-[10px]">
                <div className="flex justify-between gap-2">
                  <dt>Payment</dt>
                  <dd className="font-semibold">CASH</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Cash Tendered</dt>
                  <dd>{formatIdr(invoice.cash_received_idr ?? invoice.final_total_idr)}</dd>
                </div>
                <div className="flex justify-between gap-2 font-semibold">
                  <dt>Change Due</dt>
                  <dd>{formatIdr(invoice.cash_change_idr ?? 0)}</dd>
                </div>
              </dl>
            ) : (
              <dl className="space-y-0.5 text-[10px]">
                <div className="flex justify-between gap-2">
                  <dt>Payment</dt>
                  <dd className="font-semibold">QRIS (PAID)</dd>
                </div>
                {invoice.payment_reference ? (
                  <div className="flex justify-between gap-2">
                    <dt>Ref</dt>
                    <dd>{invoice.payment_reference}</dd>
                  </div>
                ) : null}
              </dl>
            )}

            <hr className="thermal-receipt-divider border-0 border-t border-dashed border-[#000000] my-2" />
            <p className="text-center text-[10px]">Thank you for visiting StarsGlu Cafe!</p>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
