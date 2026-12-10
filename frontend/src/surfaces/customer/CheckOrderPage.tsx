import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Check,
  ChefHat,
  Clock,
  Coffee,
  PackageCheck,
  ReceiptText,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  formatIdr,
  formatUniqueCodePadded,
  formatWibDateTime,
  SGC_CODE_REGEX,
  type OrderDto,
  type OrderStatus,
} from '@starsglu/contracts';
import { ApiClientError, apiFetch } from '../../shared/apiClient';
import { ActionableErrorBanner, Button, PayableIdrAmount, StatusPill } from '../../shared/components';
import { formatDestination, isTableDestination } from '../../shared/destination';
import { CustomerShell } from '../../shared/shells';

const POLL_INTERVAL_MS = 5000;
const ACTIVE_POLL_STATUSES: ReadonlyArray<OrderStatus> = [
  'WAITING_PAYMENT',
  'PAID',
  'IN_PROGRESS',
  'READY',
];

const TRACKING_STEPS = [
  { status: 'PAID' as const, label: 'Paid', icon: ReceiptText },
  { status: 'IN_PROGRESS' as const, label: 'In Progress', icon: ChefHat },
  { status: 'READY' as const, label: 'Ready', icon: Coffee },
  { status: 'COMPLETED' as const, label: 'Completed', icon: PackageCheck },
] as const;

function getStepIndex(status: OrderStatus): number {
  const index = TRACKING_STEPS.findIndex((step) => step.status === status);
  return index >= 0 ? index : 0;
}

export function CheckOrderPage() {
  const location = useLocation();
  const [codeInput, setCodeInput] = useState('');
  const [formatError, setFormatError] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<{
    kind: 'not_found' | 'rate_limited' | 'generic';
    message: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [order, setOrder] = useState<OrderDto | null>(null);

  const fetchOrderStatus = useCallback(
    async (receiptCode: string, silent: boolean = false) => {
      if (!silent) {
        setLoading(true);
        setLookupError(null);
      }

      try {
        const result = await apiFetch<OrderDto>(
          `/api/v1/orders/lookup/${encodeURIComponent(receiptCode)}`,
        );
        setOrder(result);
        setLookupError(null);
      } catch (err) {
        if (!silent) {
          setOrder(null);
        }
        if (err instanceof ApiClientError) {
          if (err.status === 429) {
            setLookupError({
              kind: 'rate_limited',
              message: err.message,
            });
          } else if (err.status === 404) {
            setLookupError({
              kind: 'not_found',
              message: 'Order ID not found',
            });
          } else {
            setLookupError({
              kind: 'generic',
              message: err.message,
            });
          }
        } else {
          setLookupError({
            kind: 'generic',
            message: err instanceof Error ? err.message : 'Unable to check order status.',
          });
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [],
  );

  const trackingCode = order ? (order.receipt_lookup_code ?? order.slip_code) : null;
  const shouldPoll = Boolean(order && ACTIVE_POLL_STATUSES.includes(order.order_status));

  useEffect(() => {
    const paramCode = new URLSearchParams(location.search).get('code')?.trim().toUpperCase();
    if (paramCode && SGC_CODE_REGEX.test(paramCode)) {
      setCodeInput(paramCode);
      setFormatError(null);
      void fetchOrderStatus(paramCode, false);
    }
  }, [location.search, fetchOrderStatus]);

  useEffect(() => {
    if (!trackingCode || !shouldPoll) return;

    const timer = window.setInterval(() => {
      void fetchOrderStatus(trackingCode, true);
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [trackingCode, shouldPoll, fetchOrderStatus]);

  const handleInputChange = (rawValue: string) => {
    const upper = rawValue.toUpperCase();
    setCodeInput(upper);
    setLookupError(null);
    if (formatError && (upper.trim() === '' || SGC_CODE_REGEX.test(upper.trim()))) {
      setFormatError(null);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = codeInput.trim().toUpperCase();
    setCodeInput(normalized);

    if (!SGC_CODE_REGEX.test(normalized)) {
      setOrder(null);
      setLookupError(null);
      setFormatError(
        'Enter a valid Order Code in SGC-XXXXXX format (6 characters after SGC-, excluding 0, O, 1, I).',
      );
      return;
    }

    setFormatError(null);
    await fetchOrderStatus(normalized, false);
  };

  const activeStepIndex = order ? getStepIndex(order.order_status) : -1;
  const isUnpaid = order?.order_status === 'WAITING_PAYMENT';
  const isCancelled = order?.order_status === 'CANCELLED';
  const billItems = order?.invoice?.items_snapshot_json ?? order?.items ?? [];

  return (
    <CustomerShell variant="narrow">
      <div className="space-y-5 pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-[-0.02em] text-text-primary">
              Check Order Status
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              Enter your <span className="font-mono font-semibold">SGC-XXXXXX</span> order code
              from your checkout slip or cashier receipt.
            </p>
          </div>
        </div>

        {/* Receipt Lookup Form */}
        <section
          aria-labelledby="lookup-form-heading"
          className="rounded-[16px] bg-surface border border-border-subtle p-4 sm:p-6"
        >
          <h2 id="lookup-form-heading" className="sr-only">
            Order Code Lookup
          </h2>

          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="receipt-code-input"
                className="block text-sm font-semibold text-text-primary"
              >
                Order Code
              </label>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search
                    className="w-4 h-4 text-text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <input
                    id="receipt-code-input"
                    type="text"
                    value={codeInput}
                    maxLength={12}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(e) => handleInputChange(e.target.value)}
                    placeholder="SGC-8K4M9P"
                    aria-invalid={Boolean(formatError)}
                    aria-describedby={formatError ? 'receipt-format-error' : 'receipt-format-hint'}
                    className={`w-full h-11 rounded-sm bg-surface pl-10 pr-3 font-mono text-sm font-semibold uppercase tracking-wider text-text-primary placeholder:text-text-muted placeholder:font-normal border transition-colors duration-150 ${
                      formatError ? 'border-status-danger-text' : 'border-border-strong'
                    }`}
                  />
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={loading}
                  className="sm:min-w-[140px]"
                >
                  Check Status
                </Button>
              </div>

              {formatError ? (
                <p
                  id="receipt-format-error"
                  role="alert"
                  className="text-xs font-medium text-status-danger-text"
                >
                  {formatError}
                </p>
              ) : (
                <p id="receipt-format-hint" className="text-xs text-text-muted">
                  Format: <span className="font-mono font-semibold">SGC-</span> followed by 6
                  characters from your order slip.
                </p>
              )}
            </div>
          </form>
        </section>

        {/* 404 / 429 / Generic Lookup Errors */}
        {lookupError ? (
          <ActionableErrorBanner
            tone={lookupError.kind === 'rate_limited' ? 'warning' : 'danger'}
            code={
              lookupError.kind === 'rate_limited'
                ? 'LOOKUP_RATE_LIMITED'
                : lookupError.kind === 'not_found'
                  ? 'ORDER_NOT_FOUND'
                  : undefined
            }
            title={
              lookupError.kind === 'rate_limited'
                ? 'Lookup cooldown active'
                : lookupError.kind === 'not_found'
                  ? 'Order ID not found'
                  : 'Lookup failed'
            }
            message={
              lookupError.kind === 'not_found'
                ? 'Order ID not found. Please double-check the SGC- code on your order slip.'
                : lookupError.message
            }
            onRetry={
              lookupError.kind === 'generic' && SGC_CODE_REGEX.test(codeInput)
                ? () => void fetchOrderStatus(codeInput, false)
                : undefined
            }
            onReset={
              lookupError.kind !== 'rate_limited'
                ? () => {
                    setCodeInput('');
                    setLookupError(null);
                    setFormatError(null);
                  }
                : undefined
            }
            resetLabel="Clear Code"
          />
        ) : null}

        {/* Live Status Stepper & Itemized IDR Bill */}
        {order ? (
          <div className="space-y-5" data-testid="check-order-result">
            {/* Order Status Card */}
            <section
              aria-labelledby="order-progress-heading"
              className="rounded-[20px] bg-surface border border-border-subtle p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      data-testid="lookup-receipt-code"
                      className="font-mono text-lg sm:text-xl font-bold tracking-wider text-text-primary tabular-nums"
                    >
                      {trackingCode}
                    </span>
                    <StatusPill status={order.order_status} />
                  </div>
                  <p className="text-sm text-text-secondary tabular-nums">
                    {order.customer_name} · {isTableDestination(order.table_code) ? 'Table ' : ''}
                    <span className="font-mono font-semibold text-text-primary">
                      {formatDestination(order.table_code)}
                    </span>
                    {' · '}
                    {formatWibDateTime(order.paid_at ?? order.created_at)}
                  </p>
                  {order.invoice?.invoice_number ? (
                    <p className="font-mono text-xs text-text-muted tabular-nums">
                      Invoice: {order.invoice.invoice_number}
                    </p>
                  ) : null}
                </div>

                <div className="flex items-center gap-2">
                  {shouldPoll ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-vivid-cyan-100 border border-status-info-border px-2.5 py-1 text-xs font-semibold text-accent-text">
                      <Clock className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                      <span>Live updates (5s)</span>
                    </span>
                  ) : null}

                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => trackingCode && void fetchOrderStatus(trackingCode, false)}
                    leftIcon={
                      <RefreshCw className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                    }
                  >
                    Refresh
                  </Button>
                </div>
              </div>

              {/* 4-Step Status Stepper */}
              <div>
                <h2 id="order-progress-heading" className="sr-only">
                  Preparation Progress
                </h2>
                {isUnpaid || isCancelled ? (
                  <p
                    data-testid="order-status-note"
                    className="rounded-[14px] border border-border-subtle bg-surface-subtle/60 p-3.5 text-sm text-text-secondary"
                  >
                    {isUnpaid
                      ? 'Waiting for payment. Show this code at the cashier counter to pay; this page updates automatically.'
                      : 'This order was cancelled'}
                  </p>
                ) : null}
                <ol
                  aria-label="Order status progress"
                  data-testid="order-status-stepper"
                  className={`grid grid-cols-2 sm:grid-cols-4 gap-3 ${
                    isUnpaid || isCancelled ? 'hidden' : ''
                  }`}
                >
                  {TRACKING_STEPS.map((step, index) => {
                    const isCompleted = index < activeStepIndex;
                    const isCurrent = index === activeStepIndex;
                    const isReadyCurrent = isCurrent && step.status === 'READY';
                    const Icon = step.icon;

                    return (
                      <li
                        key={step.status}
                        aria-current={isCurrent ? 'step' : undefined}
                        className={`rounded-[14px] border p-3.5 flex flex-col gap-2 transition-colors duration-150 ${
                          isReadyCurrent
                            ? 'bg-vivid-cyan border-storm-green text-text-on-cyan'
                            : isCurrent
                              ? 'bg-storm-green border-storm-green text-text-inverse'
                              : isCompleted
                                ? 'bg-status-success-bg/70 border-status-success-border text-text-primary'
                                : 'bg-surface-subtle/60 border-border-subtle text-text-muted'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`w-7 h-7 rounded-full inline-flex items-center justify-center ${
                              isReadyCurrent
                                ? 'bg-storm-green text-vivid-cyan'
                                : isCurrent
                                  ? 'bg-vivid-cyan text-text-on-cyan'
                                  : isCompleted
                                    ? 'bg-status-success-text text-text-inverse'
                                    : 'bg-surface border border-border-strong text-text-muted'
                            }`}
                          >
                            {isCompleted ? (
                              <Check className="w-4 h-4" strokeWidth={2.5} aria-hidden="true" />
                            ) : (
                              <Icon className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                            )}
                          </span>

                          <span
                            className={`text-[11px] font-semibold uppercase tracking-wide ${
                              isReadyCurrent
                                ? 'text-text-on-cyan'
                                : isCurrent
                                  ? 'text-vivid-cyan'
                                  : isCompleted
                                    ? 'text-status-success-text'
                                    : 'text-text-muted'
                            }`}
                          >
                            {isCurrent ? 'Current' : isCompleted ? 'Done' : 'Pending'}
                          </span>
                        </div>

                        <span className="font-display text-sm font-semibold">{step.label}</span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </section>

            {/* Itemized IDR Bill */}
            <section
              aria-labelledby="order-bill-heading"
              className="rounded-[16px] bg-surface border border-border-subtle p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2
                  id="order-bill-heading"
                  className="font-display text-lg font-semibold text-text-primary"
                >
                  Itemized Receipt
                </h2>
                <span className="text-xs font-semibold text-text-secondary">
                  {isUnpaid ? 'Pay' : 'Paid'} via {order.payment_method === 'QR' ? 'QRIS' : 'Cash'}
                </span>
              </div>

              <ul className="divide-y divide-border-subtle" aria-label="Order items">
                {billItems.map((item) => (
                  <li key={item.id} className="py-3 first:pt-1 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-semibold text-text-primary tabular-nums">
                        {item.product_name_snapshot} × {item.quantity}
                      </p>
                      {item.options_snapshot_json.length > 0 ? (
                        <p className="text-xs text-text-secondary">
                          {item.options_snapshot_json.map((o) => o.option_name).join(' · ')}
                        </p>
                      ) : null}
                      {item.optional_request ? (
                        <p className="text-xs text-text-muted">Note: {item.optional_request}</p>
                      ) : null}
                    </div>
                    <span className="font-sans text-sm font-bold text-text-primary tabular-nums whitespace-nowrap">
                      {formatIdr(item.line_subtotal_idr)}
                    </span>
                  </li>
                ))}
              </ul>

              <dl className="pt-3 border-t border-border-subtle space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-secondary">Subtotal</dt>
                  <dd className="font-semibold text-text-primary tabular-nums">
                    {formatIdr(order.subtotal_idr)}
                  </dd>
                </div>

                {order.discount_idr > 0 ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-text-secondary">
                      Discount
                      {order.coupon_code_snapshot ? ` (${order.coupon_code_snapshot})` : ''}
                    </dt>
                    <dd className="font-semibold text-status-success-text tabular-nums">
                      {formatIdr(-order.discount_idr)}
                    </dd>
                  </div>
                ) : null}

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-secondary">Service Charge</dt>
                  <dd
                    data-testid="lookup-service-charge"
                    className="font-semibold text-text-primary tabular-nums"
                  >
                    {formatIdr(order.service_charge_idr)}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-secondary">Tax 11%</dt>
                  <dd className="font-semibold text-text-primary tabular-nums">
                    {formatIdr(order.tax_idr)}
                  </dd>
                </div>

                {order.rounding_adjustment_idr > 0 ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-text-secondary">Pembulatan (Rounding)</dt>
                    <dd className="font-semibold text-text-primary tabular-nums">
                      +{formatIdr(order.rounding_adjustment_idr)}
                    </dd>
                  </div>
                ) : null}

                {order.unique_payment_code_idr > 0 ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-accent-text font-medium">
                      Unique Payment Code (#{formatUniqueCodePadded(order.unique_payment_code_idr)})
                    </dt>
                    <dd
                      data-testid="lookup-unique-payment-code"
                      className="font-semibold text-accent-text tabular-nums"
                    >
                      +{formatIdr(order.unique_payment_code_idr)}
                    </dd>
                  </div>
                ) : null}

                <div className="pt-2.5 border-t border-border-subtle flex items-center justify-between gap-2">
                  <dt className="font-display text-base font-bold text-text-primary">
                    {isUnpaid ? 'Total Payable' : isCancelled ? 'Total' : 'Total Paid'}
                  </dt>
                  <dd
                    data-testid="lookup-final-total"
                    className="font-display text-lg font-bold text-text-primary tabular-nums"
                  >
                    <PayableIdrAmount
                      amount={order.total_payable_idr ?? order.final_total_idr}
                      highlightLast3={order.unique_payment_code_idr > 0}
                    />
                  </dd>
                </div>
              </dl>
            </section>
          </div>
        ) : null}
      </div>
    </CustomerShell>
  );
}
