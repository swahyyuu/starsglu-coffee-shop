import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, Store } from 'lucide-react';
import { formatIdr, formatUniqueCodePadded, type OrderDto } from '@starsglu/contracts';
import { Button, Modal, PayableIdrAmount, StatusPill } from '../../shared/components';
import { formatDestination } from '../../shared/destination';

export interface CheckoutSlipModalProps {
  order: OrderDto | null;
  open: boolean;
  onClose: () => void;
}

function getRemainingSeconds(expiresAtIso: string, nowMs: number): number {
  const expiresMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs)) return 0;
  return Math.max(0, Math.floor((expiresMs - nowMs) / 1000));
}

function formatCountdownMmSs(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function CheckoutSlipModal({ order, open, onClose }: CheckoutSlipModalProps) {
  const [remainingSeconds, setRemainingSeconds] = useState<number>(() =>
    order ? getRemainingSeconds(order.expires_at, Date.now()) : 0,
  );

  useEffect(() => {
    if (!open || !order) return;

    const update = () => {
      setRemainingSeconds(getRemainingSeconds(order.expires_at, Date.now()));
    };
    update();

    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [open, order]);

  if (!order) return null;

  const countdownText = formatCountdownMmSs(remainingSeconds);
  const paymentLabel = order.payment_method === 'QR' ? 'QRIS (Static QR)' : 'Cash at Counter';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Order Slip Created"
      description="Show this slip at the cashier counter to verify availability and pay."
      closeOnBackdrop={false}
      footer={
        <div className="w-full flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <Link
            to="/menu"
            onClick={onClose}
            className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-md bg-storm-green text-text-inverse text-sm font-semibold hover:bg-storm-green-800 transition-colors duration-150"
          >
            Back to Menu
          </Link>
          <Button variant="secondary" onClick={onClose}>
            Done
          </Button>
        </div>
      }
    >
      <div className="space-y-4" data-testid="checkout-slip-modal">
        {/* Highlighted Slip Code & Status */}
        <div className="rounded-[16px] bg-storm-green text-text-inverse p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <StatusPill status="WAITING_PAYMENT" label="WAITING_PAYMENT" />
            <span className="inline-flex items-center gap-1.5 rounded-full bg-storm-green-800 border border-storm-green-600 px-3 py-1 font-mono text-xs font-semibold text-vivid-cyan tabular-nums">
              <Clock className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
              <span data-testid="slip-countdown">{countdownText}</span>
            </span>
          </div>

          <div className="text-center py-1">
            <p className="text-xs font-medium text-storm-green-200">Your Order Code</p>
            <p
              data-testid="slip-code"
              className="mt-1 font-mono text-3xl font-bold tracking-wider text-vivid-cyan tabular-nums"
            >
              {order.receipt_lookup_code ?? order.slip_code}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-storm-green-800 text-sm">
            <div>
              <p className="text-xs text-storm-green-200">Customer Name</p>
              <p className="mt-0.5 font-semibold text-text-inverse truncate">
                {order.customer_name}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-storm-green-200">Table</p>
              <p className="mt-0.5 font-mono font-bold text-text-inverse tabular-nums">
                {formatDestination(order.table_code)}
              </p>
            </div>
          </div>
        </div>

        {/* Exact IDR Total & Payment Method */}
        <div className="rounded-[14px] border border-border-subtle bg-surface p-4 space-y-2.5">
          <div className="flex items-center justify-between text-sm">
            <span className="text-text-secondary">Payment Intent</span>
            <span className="font-semibold text-text-primary">{paymentLabel}</span>
          </div>

          <div className="flex items-center justify-between text-xs text-text-secondary tabular-nums">
            <span>Service Charge</span>
            <span className="font-semibold text-text-primary">
              {formatIdr(order.service_charge_idr)}
            </span>
          </div>

          {order.unique_payment_code_idr > 0 ? (
            <div className="flex items-center justify-between text-xs text-accent-text tabular-nums">
              <span>
                Unique Payment Code (#{formatUniqueCodePadded(order.unique_payment_code_idr)})
              </span>
              <span data-testid="slip-unique-payment-code" className="font-semibold">
                +{formatIdr(order.unique_payment_code_idr)}
              </span>
            </div>
          ) : null}

          <div className="flex items-center justify-between text-sm">
            <span className="text-text-secondary">Total Payable</span>
            <span
              data-testid="slip-total-payable"
              className="font-sans text-lg font-bold text-text-primary tabular-nums"
            >
              <PayableIdrAmount
                amount={order.total_payable_idr ?? order.final_total_idr}
                highlightLast3={order.unique_payment_code_idr > 0}
              />
            </span>
          </div>
        </div>

        {/* Counter Instructions */}
        <div className="rounded-[14px] border border-status-info-border bg-vivid-cyan-100/70 p-4 flex items-start gap-3">
          <Store className="w-5 h-5 text-accent-text shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
          <div className="space-y-1 text-xs sm:text-sm text-text-primary">
            <p className="font-semibold">Present this slip at the cashier counter</p>
            <p className="text-text-secondary leading-relaxed">
              Our cashier will confirm item availability face-to-face, collect payment, and print
              your receipt. Track your order anytime at <span className="font-mono font-semibold">/check-order</span>{' '}
              with this same code. Unpaid slips expire automatically after 30 minutes.
            </p>
          </div>
        </div>
      </div>
    </Modal>
  );
}
