import { QRCodeSVG } from 'qrcode.react';
import { QrCode, Smartphone } from 'lucide-react';
import { formatIdr, formatUniqueCodePadded, type OrderDto } from '@starsglu/contracts';
import { Button, Modal, PayableIdrAmount, StatusPill } from '../../shared/components';
import { formatDestination } from '../../shared/destination';
import { resolvePublicAppOrigin } from '../../shared/publicUrl';

export interface WalkInQrModalProps {
  open: boolean;
  order: OrderDto | null;
  onClose: () => void;
}

export function WalkInQrModal({ open, order, onClose }: WalkInQrModalProps) {
  if (!order) {
    return null;
  }

  const trackingCode = order.receipt_lookup_code ?? order.slip_code;
  const appOrigin = resolvePublicAppOrigin();
  const checkOrderUrl = appOrigin
    ? `${appOrigin}/check-order?code=${encodeURIComponent(trackingCode)}`
    : `/check-order?code=${encodeURIComponent(trackingCode)}`;

  const showQrisQr =
    order.payment_method === 'QR' &&
    order.order_status === 'WAITING_PAYMENT' &&
    Boolean(order.qris_charge?.qr_payload);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Walk-In Order Customer QR"
      description="Let the customer scan to track live preparation status or complete QRIS payment."
      maxWidthClass="max-w-[580px]"
      footer={
        <Button variant="highlight" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div data-testid="walkin-qr-modal" className="space-y-4">
        <div className="rounded-md bg-surface-subtle border border-border-subtle px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-sm font-bold text-text-primary tabular-nums">
                {trackingCode}
              </span>
              <StatusPill status={order.order_status} />
            </div>
            <p className="text-xs text-text-secondary">
              {order.customer_name} · {formatDestination(order.table_code)}
            </p>
          </div>
          <span className="font-mono text-base font-bold text-text-primary tabular-nums">
            <PayableIdrAmount
              amount={order.total_payable_idr ?? order.final_total_idr}
              highlightLast3={order.unique_payment_code_idr > 0}
            />
          </span>
        </div>

        <div
          className={
            showQrisQr ? 'grid grid-cols-1 sm:grid-cols-2 gap-4' : 'grid grid-cols-1 gap-4'
          }
        >
          {showQrisQr && order.qris_charge ? (
            <section
              data-testid="walkin-qris-qr"
              aria-label="QRIS Payment QR"
              className="rounded-lg border border-border-subtle bg-surface p-4 flex flex-col items-center text-center gap-3"
            >
              <div className="inline-flex items-center gap-1.5 rounded-full bg-vivid-cyan-100 border border-status-info-border px-2.5 py-0.5 text-[11px] font-semibold text-status-info-text">
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                <span>QRIS Payment QR</span>
              </div>

              <div className="p-3 rounded-md bg-white border-2 border-storm-green">
                <QRCodeSVG
                  value={order.qris_charge.qr_payload}
                  size={160}
                  bgColor="#FFFFFF"
                  fgColor="#0F282F"
                  level="M"
                  title={`QRIS payment code for ${trackingCode}`}
                />
              </div>

              <div className="space-y-1">
                <p
                  data-testid="walkin-qris-total-payable"
                  className="font-mono text-sm font-bold text-text-primary tabular-nums"
                >
                  <PayableIdrAmount
                    amount={order.total_payable_idr ?? order.final_total_idr}
                    highlightLast3={order.unique_payment_code_idr > 0}
                  />
                </p>
                {order.unique_payment_code_idr > 0 ? (
                  <p
                    data-testid="walkin-qris-unique-code"
                    className="text-[11px] font-semibold text-accent-text tabular-nums"
                  >
                    Unique Code (#{formatUniqueCodePadded(order.unique_payment_code_idr)}): +
                    {formatIdr(order.unique_payment_code_idr)}
                  </p>
                ) : null}
                <p className="font-mono text-[11px] text-text-muted break-all">
                  Ref: {order.qris_charge.provider_ref}
                </p>
              </div>
            </section>
          ) : null}

          <section
            data-testid="walkin-status-qr"
            aria-label="Live Order Status QR"
            className="rounded-lg border border-border-subtle bg-surface p-4 flex flex-col items-center text-center gap-3"
          >
            <div className="inline-flex items-center gap-1.5 rounded-full bg-status-success-bg border border-status-success-border px-2.5 py-0.5 text-[11px] font-semibold text-status-success-text">
              <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Live Order Status QR</span>
            </div>

            <div className="p-3 rounded-md bg-white border-2 border-storm-green">
              <QRCodeSVG
                value={checkOrderUrl}
                size={160}
                bgColor="#FFFFFF"
                fgColor="#0F282F"
                level="M"
                title={`Live order tracker QR for ${trackingCode}`}
              />
            </div>

            <div className="space-y-0.5">
              <p className="font-mono text-xs font-bold text-text-primary tabular-nums">
                {trackingCode}
              </p>
              <p className="text-[11px] text-text-secondary">
                Scan to open <span className="font-mono">/check-order</span>
              </p>
            </div>
          </section>
        </div>
      </div>
    </Modal>
  );
}
