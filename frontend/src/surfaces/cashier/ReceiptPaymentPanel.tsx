import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  Minus,
  Plus,
  Printer,
  QrCode,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import {
  calculateCashChangeDenominations,
  calculateCouponDiscountIdr,
  calculateOrderTotals,
  evaluateCouponConditions,
  evaluateCouponEligibility,
  formatIdr,
  formatUniqueCodePadded,
  type CouponConditionCartItem,
  type CouponDto,
  type CouponEligibilityEvaluation,
  type OrderDto,
  type OrderItemInput,
  type OrderStatus,
  type PaymentMethod,
  type ProductDto,
  type TableDto,
} from '@starsglu/contracts';
import { Button, EmptyState, ErrorBanner, Modal, PayableIdrAmount, StatusPill } from '../../shared/components';
import { formatDestination } from '../../shared/destination';

export interface WalkInDraftItem {
  localId: string;
  productId: string;
  productName: string;
  categoryName: string;
  imageUrl: string | null;
  unitBasePriceIdr: number;
  selectedOptions: Array<{
    group_name: string;
    option_id: string;
    option_name: string;
    price_delta_idr: number;
  }>;
  quantity: number;
  optionalRequest: string | null;
}

export interface WalkInDraftState {
  customerName: string;
  tableCode: string;
  couponCode: string | null;
  paymentMethod: PaymentMethod;
  items: WalkInDraftItem[];
}

export interface ReceiptPaymentPanelProps {
  order: OrderDto | null;
  walkInDraft: WalkInDraftState | null;
  tables: TableDto[];
  products: ProductDto[];
  activeCoupons: CouponDto[];
  serviceChargeIdr: number;
  submitting: boolean;
  panelError: string | null;
  onDismissError: () => void;
  onUpdateWalkInDraft: (updater: (prev: WalkInDraftState) => WalkInDraftState) => void;
  onDiscardWalkIn: () => void;
  onSubmitWalkIn: () => void | Promise<void>;
  onSwitchToCatalog: () => void;
  onEditOrderItems: (
    orderId: string,
    payload: {
      table_code?: string;
      customer_name?: string;
      coupon_code?: string | null;
      items: OrderItemInput[];
    },
  ) => void | Promise<void>;
  onVerifyPayment: (
    orderId: string,
    payload: {
      availability_confirmed: true;
      confirmed_payment_method: PaymentMethod;
      apply_cash_rounding: boolean;
      cash_received_idr: number | null;
      payment_reference: string | null;
    },
  ) => void | Promise<void>;
  onTransitionStatus: (
    orderId: string,
    nextStatus: 'IN_PROGRESS' | 'READY' | 'COMPLETED' | 'CANCELLED',
    cancelReason?: string,
  ) => void | Promise<void>;
  onOpenReceipt: (order: OrderDto) => void;
  onOpenCustomerQr?: (order: OrderDto) => void;
}

interface CategorizedCouponEntry {
  coupon: CouponDto;
  evaluation: CouponEligibilityEvaluation;
}

function PosCouponPicker({
  selectId,
  label,
  selectedCode,
  activeCoupons,
  subtotalIdr,
  cartItems,
  disabled,
  onChangeCode,
}: {
  selectId: string;
  label: string;
  selectedCode: string | null;
  activeCoupons: CouponDto[];
  subtotalIdr: number;
  cartItems: CouponConditionCartItem[];
  disabled?: boolean;
  onChangeCode: (code: string) => void;
}) {
  const evaluated: CategorizedCouponEntry[] = activeCoupons.map((coupon) => ({
    coupon,
    evaluation: evaluateCouponEligibility(coupon, subtotalIdr, cartItems),
  }));
  const available = evaluated.filter((entry) => entry.evaluation.eligible);
  const unavailable = evaluated.filter((entry) => !entry.evaluation.eligible);

  const formatCouponDiscountText = (coupon: CouponDto) =>
    coupon.discount_type === 'PERCENT'
      ? `${coupon.discount_value}%`
      : formatIdr(coupon.discount_value);

  return (
    <div className="space-y-2">
      <label htmlFor={selectId} className="block text-xs font-semibold text-text-secondary">
        {label}
      </label>
      <select
        id={selectId}
        disabled={disabled}
        value={selectedCode ?? ''}
        onChange={(e) => onChangeCode(e.target.value)}
        className="w-full h-9 rounded-sm border border-border-strong bg-surface px-2.5 text-xs font-medium text-text-primary cursor-pointer"
      >
        <option value="">No coupon applied</option>
        {available.length > 0 ? (
          <optgroup label="Available Coupons">
            {available.map(({ coupon }) => (
              <option key={coupon.id} value={coupon.code}>
                {coupon.code} ({formatCouponDiscountText(coupon)}
                {coupon.min_subtotal_idr > 0 ? ` · min ${formatIdr(coupon.min_subtotal_idr)}` : ''}
                {coupon.conditions_json.length > 0 ? ' · Combo T&C' : ''})
              </option>
            ))}
          </optgroup>
        ) : null}
        {unavailable.length > 0 ? (
          <optgroup label="Unavailable Coupons">
            {unavailable.map(({ coupon, evaluation }) => (
              <option
                key={coupon.id}
                value={coupon.code}
                disabled={selectedCode !== coupon.code}
              >
                {coupon.code} ({formatCouponDiscountText(coupon)}) — {evaluation.reason_badge}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>

      {evaluated.length > 0 ? (
        <div className="space-y-1.5 text-[11px]" data-testid="pos-coupon-categories">
          <div data-testid="pos-available-coupons">
            <p className="font-semibold text-text-secondary mb-1">
              Available Coupons ({available.length})
            </p>
            {available.length === 0 ? (
              <p className="text-text-muted">No eligible coupons for current items.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {available.map(({ coupon }) => {
                  const isSelected = selectedCode === coupon.code;
                  return (
                    <button
                      key={coupon.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => onChangeCode(isSelected ? '' : coupon.code)}
                      className={[
                        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold cursor-pointer disabled:opacity-60',
                        isSelected
                          ? 'bg-storm-green text-text-inverse border-storm-green'
                          : 'bg-status-success-bg text-status-success-text border-status-success-border hover:bg-status-success-border/40',
                      ].join(' ')}
                    >
                      <span className="font-mono">{coupon.code}</span>
                      <span>· {formatCouponDiscountText(coupon)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {unavailable.length > 0 ? (
            <div data-testid="pos-unavailable-coupons">
              <p className="font-semibold text-text-secondary mb-1">
                Unavailable Coupons ({unavailable.length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {unavailable.map(({ coupon, evaluation }) => (
                  <span
                    key={coupon.id}
                    data-testid={`pos-unavailable-coupon-${coupon.code}`}
                    className="inline-flex items-center gap-1 rounded-full border border-status-warning-border bg-status-warning-bg px-2 py-0.5 text-status-warning-text"
                    title={evaluation.reason_detail ?? evaluation.reason_badge ?? undefined}
                  >
                    <span className="font-mono font-semibold">{coupon.code}</span>
                    <span>· {evaluation.reason_badge}</span>
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function formatCountdown(expiresAtIso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.parse(expiresAtIso) - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getNextFulfillmentStep(
  status: OrderStatus,
): { nextStatus: 'IN_PROGRESS' | 'READY' | 'COMPLETED'; label: string } | null {
  if (status === 'PAID') return { nextStatus: 'IN_PROGRESS', label: 'Start Preparing' };
  if (status === 'IN_PROGRESS') return { nextStatus: 'READY', label: 'Mark Ready' };
  if (status === 'READY') return { nextStatus: 'COMPLETED', label: 'Complete Order' };
  return null;
}

export function ReceiptPaymentPanel({
  order,
  walkInDraft,
  tables,
  products,
  activeCoupons,
  serviceChargeIdr,
  submitting,
  panelError,
  onDismissError,
  onUpdateWalkInDraft,
  onDiscardWalkIn,
  onSubmitWalkIn,
  onSwitchToCatalog,
  onEditOrderItems,
  onVerifyPayment,
  onTransitionStatus,
  onOpenReceipt,
  onOpenCustomerQr,
}: ReceiptPaymentPanelProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [customerNameDraft, setCustomerNameDraft] = useState('');
  const [tableCodeDraft, setTableCodeDraft] = useState('TAKE_AWAY');
  const [itemEditHint, setItemEditHint] = useState<string | null>(null);

  // Payment settlement controls (always start fresh per order — cash input never pre-filled)
  const [availabilityConfirmed, setAvailabilityConfirmed] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [dibuletin, setDibuletin] = useState(false);
  const [cashReceivedInput, setCashReceivedInput] = useState('');
  const [paymentReference, setPaymentReference] = useState('');

  // Cancel modal state
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelReasonError, setCancelReasonError] = useState<string | null>(null);

  const orderId = order?.id ?? null;
  const orderCustomerName = order?.customer_name ?? '';
  const orderTableCode = order?.table_code ?? 'TAKE_AWAY';
  const orderInitialPaymentMethod = order?.payment_method ?? 'CASH';

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Resets on every order change, including deselection (cashier tab/pane switch).
  useEffect(() => {
    setAvailabilityConfirmed(false);
    setPaymentMethod(orderInitialPaymentMethod);
    setDibuletin(false);
    setCashReceivedInput('');
    setPaymentReference('');
    setItemEditHint(null);
    setCancelModalOpen(false);
    setCancelReason('');
    setCancelReasonError(null);
  }, [orderId, orderInitialPaymentMethod]);

  // Keep synced if order metadata updates from SSE/edit or clears on tab switch
  useEffect(() => {
    if (!orderId) {
      setCustomerNameDraft('');
      setTableCodeDraft('TAKE_AWAY');
      return;
    }
    setCustomerNameDraft(orderCustomerName);
    setTableCodeDraft(orderTableCode);
  }, [orderId, orderCustomerName, orderTableCode]);

  const productCategoryById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products) {
      map.set(p.id, p.category_id);
    }
    return map;
  }, [products]);

  const productImageById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const p of products) {
      map.set(p.id, p.image_url);
    }
    return map;
  }, [products]);

  const allTableOptions = useMemo(() => {
    const codes = new Set<string>(['TAKE_AWAY']);
    for (const t of tables) {
      if (t.is_active && t.table_code !== 'COUNTER') {
        codes.add(t.table_code);
      }
    }
    if (order?.table_code && order.table_code !== 'COUNTER') {
      codes.add(order.table_code);
    }
    return Array.from(codes);
  }, [tables, order?.table_code]);

  // === Walk-In Draft Mode ===
  if (walkInDraft) {
    const draftSubtotal = walkInDraft.items.reduce((sum, item) => {
      const optionDelta = item.selectedOptions.reduce((s, o) => s + o.price_delta_idr, 0);
      return sum + (item.unitBasePriceIdr + optionDelta) * item.quantity;
    }, 0);
    const draftCartItems: CouponConditionCartItem[] = walkInDraft.items.map((item) => ({
      product_id: item.productId,
      category_id: productCategoryById.get(item.productId) ?? null,
      category_name: item.categoryName,
      quantity: item.quantity,
    }));
    const draftCoupon = walkInDraft.couponCode
      ? (activeCoupons.find((c) => c.code === walkInDraft.couponCode) ?? null)
      : null;
    const draftCouponCondEval = evaluateCouponConditions(draftCoupon?.conditions_json, draftCartItems);
    const draftDiscount = draftCouponCondEval.eligible
      ? calculateCouponDiscountIdr(draftSubtotal, draftCoupon)
      : 0;
    const draftTotals = calculateOrderTotals(
      draftSubtotal,
      draftDiscount,
      walkInDraft.paymentMethod,
      false,
      serviceChargeIdr,
    );

    return (
      <aside className="rounded-lg bg-surface border border-border-subtle p-4 sm:p-5 space-y-4">
        <div className="flex items-start justify-between gap-2 pb-3 border-b border-border-subtle">
          <div>
            <p className="font-mono text-xs font-bold text-accent-text uppercase tracking-wider">
              NEW WALK-IN ORDER
            </p>
            <h2 className="font-display text-lg font-bold text-text-primary mt-0.5">
              Counter Receipt Draft
            </h2>
          </div>
          <Button variant="ghost" size="sm" onClick={onDiscardWalkIn}>
            Cancel Draft
          </Button>
        </div>

        {panelError ? (
          <ErrorBanner tone="danger" message={panelError} onDismiss={onDismissError} />
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-[1fr_120px] gap-2.5">
          <div>
            <label
              htmlFor="walkin-customer-name"
              className="block text-xs font-semibold text-text-secondary mb-1"
            >
              Customer Name
            </label>
            <input
              id="walkin-customer-name"
              type="text"
              maxLength={60}
              value={walkInDraft.customerName}
              onChange={(e) =>
                onUpdateWalkInDraft((prev) => ({ ...prev, customerName: e.target.value }))
              }
              placeholder="Walk-In Guest"
              className="w-full h-10 rounded-sm border border-border-strong bg-surface px-3 text-sm text-text-primary"
            />
          </div>
          <div>
            <label
              htmlFor="walkin-table-code"
              className="block text-xs font-semibold text-text-secondary mb-1"
            >
              Table
            </label>
            <select
              id="walkin-table-code"
              value={walkInDraft.tableCode}
              onChange={(e) =>
                onUpdateWalkInDraft((prev) => ({ ...prev, tableCode: e.target.value }))
              }
              className="w-full h-10 rounded-sm border border-border-strong bg-surface px-2.5 text-sm font-semibold text-text-primary cursor-pointer"
            >
              {allTableOptions.map((code) => (
                <option key={code} value={code}>
                  {formatDestination(code)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
              Order List ({walkInDraft.items.reduce((s, i) => s + i.quantity, 0)})
            </h3>
            <button
              type="button"
              onClick={onSwitchToCatalog}
              className="text-xs font-semibold text-accent-text hover:underline cursor-pointer"
            >
              + Add from Catalog
            </button>
          </div>

          {walkInDraft.items.length === 0 ? (
            <div className="rounded-md border border-dashed border-border-strong bg-surface-subtle/50 p-4 text-center text-xs text-text-secondary">
              Tap <strong>+</strong> on any menu item in the left catalog grid to add items.
            </div>
          ) : (
            <ul className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
              {walkInDraft.items.map((item) => {
                const optionDelta = item.selectedOptions.reduce(
                  (sum, o) => sum + o.price_delta_idr,
                  0,
                );
                const unitPrice = item.unitBasePriceIdr + optionDelta;
                return (
                  <li
                    key={item.localId}
                    className="rounded-md border border-border-subtle bg-surface p-2.5 flex items-start gap-2.5"
                  >
                    <div className="w-11 h-11 rounded-sm bg-surface-subtle overflow-hidden shrink-0 flex items-center justify-center p-1">
                      {item.imageUrl ? (
                        <img
                          src={item.imageUrl}
                          alt={item.productName}
                          className="w-full h-full object-contain"
                        />
                      ) : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-semibold text-text-primary leading-snug">
                          {item.productName}
                        </p>
                        <span className="font-mono text-xs font-bold text-text-primary tabular-nums shrink-0">
                          {formatIdr(unitPrice * item.quantity)}
                        </span>
                      </div>
                      {item.selectedOptions.length > 0 ? (
                        <p className="mt-0.5 text-[11px] text-text-secondary">
                          {item.selectedOptions.map((o) => o.option_name).join(' · ')}
                        </p>
                      ) : null}
                      {item.optionalRequest ? (
                        <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-accent-text">
                          <FileText className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>{item.optionalRequest}</span>
                        </p>
                      ) : null}
                      <div className="mt-2 flex items-center justify-between">
                        <div className="inline-flex items-center rounded-sm border border-border-subtle bg-surface-subtle">
                          <button
                            type="button"
                            aria-label={`Decrease quantity of ${item.productName}`}
                            onClick={() =>
                              onUpdateWalkInDraft((prev) => ({
                                ...prev,
                                items:
                                  item.quantity <= 1
                                    ? prev.items.filter((i) => i.localId !== item.localId)
                                    : prev.items.map((i) =>
                                        i.localId === item.localId
                                          ? { ...i, quantity: i.quantity - 1 }
                                          : i,
                                      ),
                              }))
                            }
                            className="w-7 h-7 inline-flex items-center justify-center text-text-primary hover:bg-surface cursor-pointer"
                          >
                            <Minus className="w-3 h-3" aria-hidden="true" />
                          </button>
                          <span className="w-7 text-center text-xs font-bold tabular-nums">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            aria-label={`Increase quantity of ${item.productName}`}
                            onClick={() =>
                              onUpdateWalkInDraft((prev) => ({
                                ...prev,
                                items: prev.items.map((i) =>
                                  i.localId === item.localId
                                    ? { ...i, quantity: Math.min(20, i.quantity + 1) }
                                    : i,
                                ),
                              }))
                            }
                            className="w-7 h-7 inline-flex items-center justify-center text-text-primary hover:bg-surface cursor-pointer"
                          >
                            <Plus className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </div>

                        <button
                          type="button"
                          aria-label={`Remove ${item.productName}`}
                          onClick={() =>
                            onUpdateWalkInDraft((prev) => ({
                              ...prev,
                              items: prev.items.filter((i) => i.localId !== item.localId),
                            }))
                          }
                          className="w-7 h-7 inline-flex items-center justify-center rounded-sm text-status-danger-text hover:bg-status-danger-bg cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Walk-In Coupon Selector */}
        <div>
          <PosCouponPicker
            selectId="walkin-coupon-select"
            label="Coupon (Optional)"
            selectedCode={walkInDraft.couponCode}
            activeCoupons={activeCoupons}
            subtotalIdr={draftSubtotal}
            cartItems={draftCartItems}
            onChangeCode={(code) =>
              onUpdateWalkInDraft((prev) => ({
                ...prev,
                couponCode: code ? code : null,
              }))
            }
          />
          {draftCoupon?.terms_description ? (
            <p className="mt-1 text-[11px] text-text-secondary">{draftCoupon.terms_description}</p>
          ) : null}
          {draftCoupon && !draftCouponCondEval.eligible ? (
            <p className="mt-1 text-[11px] font-medium text-status-warning-text">
              Requires:{' '}
              {draftCouponCondEval.unmet_conditions
                .map((u) => `min ${u.required_qty}× ${u.target_label} (have ${u.current_qty})`)
                .join(', ')}
            </p>
          ) : null}
        </div>

        {/* Walk-In Totals */}
        <dl className="rounded-md bg-surface-subtle p-3 space-y-1.5 text-xs tabular-nums">
          <div className="flex justify-between text-text-secondary">
            <dt>Subtotal</dt>
            <dd className="font-semibold text-text-primary">{formatIdr(draftTotals.subtotal_idr)}</dd>
          </div>
          {draftTotals.discount_idr > 0 ? (
            <div className="flex justify-between text-status-success-text">
              <dt>Coupon ({walkInDraft.couponCode})</dt>
              <dd className="font-semibold">-{formatIdr(draftTotals.discount_idr)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between text-text-secondary">
            <dt>Service Charge</dt>
            <dd data-testid="walkin-service-charge" className="font-semibold text-text-primary">
              {formatIdr(draftTotals.service_charge_idr)}
            </dd>
          </div>
          <div className="flex justify-between text-text-secondary">
            <dt>Tax 11%</dt>
            <dd className="font-semibold text-text-primary">{formatIdr(draftTotals.tax_idr)}</dd>
          </div>
          <div className="flex justify-between items-baseline pt-2 border-t border-border-subtle text-sm font-bold text-text-primary">
            <dt>Estimated Total</dt>
            <dd className="font-mono text-base">{formatIdr(draftTotals.final_total_idr)}</dd>
          </div>
        </dl>

        {/* Walk-In Payment Intent */}
        <div
          role="group"
          aria-label="Walk-in payment intent"
          className="grid grid-cols-2 gap-2"
        >
          {(['CASH', 'QR'] as const).map((method) => {
            const active = walkInDraft.paymentMethod === method;
            return (
              <button
                key={method}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  onUpdateWalkInDraft((prev) => ({ ...prev, paymentMethod: method }))
                }
                className={[
                  'min-h-[40px] rounded-sm border px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer',
                  active
                    ? 'bg-storm-green text-text-inverse border-storm-green'
                    : 'bg-surface text-text-primary border-border-strong hover:bg-surface-subtle',
                ].join(' ')}
              >
                {method === 'CASH' ? (
                  <Banknote className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <QrCode className="w-4 h-4" aria-hidden="true" />
                )}
                <span>{method === 'CASH' ? 'Cash' : 'QRIS'}</span>
              </button>
            );
          })}
        </div>

        <Button
          variant="highlight"
          size="lg"
          fullWidth
          loading={submitting}
          disabled={walkInDraft.items.length === 0 || !walkInDraft.customerName.trim()}
          onClick={() => void onSubmitWalkIn()}
        >
          Create Walk-In Order
        </Button>
      </aside>
    );
  }

  // === No Order Selected ===
  if (!order) {
    return (
      <aside className="rounded-lg bg-surface border border-border-subtle p-5">
        <EmptyState
          icon={<ShoppingBag className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />}
          title="No order selected"
          description="Select an order from the queue to inspect items, edit unpaid slips, or settle payment."
        />
      </aside>
    );
  }

  const isUnpaid = order.order_status === 'WAITING_PAYMENT' && order.payment_status === 'UNPAID';
  const nextStep = getNextFulfillmentStep(order.order_status);

  const previewTotals = isUnpaid
    ? calculateOrderTotals(
        order.subtotal_idr,
        order.discount_idr,
        paymentMethod,
        dibuletin,
        order.service_charge_idr,
        paymentMethod === 'QR' ? order.unique_payment_code_idr : 0,
      )
    : {
        subtotal_idr: order.subtotal_idr,
        discount_idr: order.discount_idr,
        service_charge_idr: order.service_charge_idr,
        taxable_idr: order.taxable_idr,
        tax_idr: order.tax_idr,
        pre_rounding_total_idr: order.pre_rounding_total_idr,
        rounding_adjustment_idr: order.rounding_adjustment_idr,
        unique_payment_code_idr: order.unique_payment_code_idr,
        total_payable_idr: order.total_payable_idr ?? order.final_total_idr,
        final_total_idr: order.final_total_idr,
      };

  const orderCartItemsForCoupon: CouponConditionCartItem[] = order.items.map((item) => ({
    product_id: item.product_id,
    category_id: productCategoryById.get(item.product_id) ?? null,
    category_name: item.category_name_snapshot,
    quantity: item.quantity,
  }));

  const dibuletinDeltaPreview =
    paymentMethod === 'CASH'
      ? calculateOrderTotals(
          order.subtotal_idr,
          order.discount_idr,
          'CASH',
          true,
          order.service_charge_idr,
        ).rounding_adjustment_idr
      : 0;

  const parsedCashReceived =
    cashReceivedInput.trim() === '' ? null : Number.parseInt(cashReceivedInput, 10);
  const cashReceivedValid =
    parsedCashReceived !== null &&
    Number.isSafeInteger(parsedCashReceived) &&
    parsedCashReceived >= previewTotals.final_total_idr;

  const cashInsufficient =
    paymentMethod === 'CASH' &&
    parsedCashReceived !== null &&
    Number.isSafeInteger(parsedCashReceived) &&
    parsedCashReceived < previewTotals.final_total_idr;

  const changeBreakdown =
    paymentMethod === 'CASH' && cashReceivedValid && parsedCashReceived !== null
      ? calculateCashChangeDenominations(parsedCashReceived, previewTotals.final_total_idr)
      : null;

  const canVerifyPayment =
    isUnpaid &&
    availabilityConfirmed &&
    (paymentMethod === 'QR' || cashReceivedValid) &&
    !submitting;

  const buildOrderItemInputs = (
    itemsList: OrderDto['items'],
  ): OrderItemInput[] =>
    itemsList.map((item) => ({
      product_id: item.product_id,
      option_ids: item.options_snapshot_json.map((o) => o.option_id),
      quantity: item.quantity,
      optional_request: item.optional_request,
    }));

  const handleAdjustItemQty = (itemId: string, nextQty: number) => {
    setItemEditHint(null);
    if (nextQty < 1) {
      if (order.items.length <= 1) {
        setItemEditHint(
          'An unpaid order must keep at least 1 item. Use Cancel Unpaid Order to void it.',
        );
        return;
      }
      const nextItems = order.items.filter((i) => i.id !== itemId);
      void onEditOrderItems(order.id, {
        items: buildOrderItemInputs(nextItems),
        coupon_code: order.coupon_code_snapshot,
      });
      return;
    }

    const boundedQty = Math.min(20, nextQty);
    const nextItems = order.items.map((i) =>
      i.id === itemId ? { ...i, quantity: boundedQty } : i,
    );
    void onEditOrderItems(order.id, {
      items: buildOrderItemInputs(nextItems),
      coupon_code: order.coupon_code_snapshot,
    });
  };

  const handleRemoveItem = (itemId: string) => {
    setItemEditHint(null);
    if (order.items.length <= 1) {
      setItemEditHint(
        'An unpaid order must keep at least 1 item. Use Cancel Unpaid Order to void it.',
      );
      return;
    }
    const nextItems = order.items.filter((i) => i.id !== itemId);
    void onEditOrderItems(order.id, {
      items: buildOrderItemInputs(nextItems),
      coupon_code: order.coupon_code_snapshot,
    });
  };

  const handleMetadataBlurOrSave = (nextName: string, nextTable: string) => {
    if (!isUnpaid) return;
    const trimmedName = nextName.trim();
    if (!trimmedName) return;
    if (trimmedName === order.customer_name && nextTable === order.table_code) return;
    void onEditOrderItems(order.id, {
      customer_name: trimmedName,
      table_code: nextTable,
      coupon_code: order.coupon_code_snapshot,
      items: buildOrderItemInputs(order.items),
    });
  };

  const handleCouponChange = (nextCode: string) => {
    if (!isUnpaid) return;
    void onEditOrderItems(order.id, {
      coupon_code: nextCode ? nextCode : null,
      items: buildOrderItemInputs(order.items),
    });
  };

  const handleSubmitVerification = () => {
    if (!canVerifyPayment) return;
    void onVerifyPayment(order.id, {
      availability_confirmed: true,
      confirmed_payment_method: paymentMethod,
      apply_cash_rounding: paymentMethod === 'CASH' ? dibuletin : false,
      cash_received_idr: paymentMethod === 'CASH' ? parsedCashReceived : null,
      payment_reference: paymentMethod === 'QR' ? paymentReference.trim() || null : null,
    });
  };

  const handleConfirmCancel = () => {
    const trimmed = cancelReason.trim();
    if (trimmed.length < 2) {
      setCancelReasonError('Please enter a brief cancellation reason (min 2 characters).');
      return;
    }
    setCancelReasonError(null);
    setCancelModalOpen(false);
    void onTransitionStatus(order.id, 'CANCELLED', trimmed);
  };

  const quickCashValues = Array.from(
    new Set([previewTotals.final_total_idr, 20_000, 50_000, 100_000]),
  );

  return (
    <aside
      data-testid="receipt-payment-panel"
      className="rounded-lg bg-surface border border-border-subtle p-4 sm:p-5 space-y-4"
    >
      <h2 className="sr-only">Receipt and Payment Inspector</h2>
      {/* Header: Slip / SGC ID + Status Pill + Customer QR */}
      <div className="flex items-start justify-between gap-2 pb-3 border-b border-border-subtle">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              data-testid="panel-order-code"
              className="font-mono text-sm font-bold text-text-primary tabular-nums"
            >
              {order.receipt_lookup_code ?? order.slip_code}
            </span>
            <StatusPill status={order.order_status} />
          </div>
          {order.invoice?.invoice_number ? (
            <p className="mt-1 font-mono text-[11px] text-text-secondary tabular-nums">
              {order.invoice.invoice_number}
            </p>
          ) : isUnpaid ? (
            <p className="mt-1 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-status-warning-text tabular-nums">
              <Clock className="w-3 h-3" aria-hidden="true" />
              Expires in {formatCountdown(order.expires_at, nowMs)}
            </p>
          ) : null}
        </div>
        {isUnpaid && onOpenCustomerQr ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onOpenCustomerQr(order)}
            leftIcon={<QrCode className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Customer QR
          </Button>
        ) : null}
      </div>

      {panelError ? (
        <ErrorBanner tone="danger" message={panelError} onDismiss={onDismissError} />
      ) : null}

      {order.coupon_detached_reason ? (
        <ErrorBanner
          tone="warning"
          title="Coupon revalidation notice"
          message={order.coupon_detached_reason}
        />
      ) : null}

      {/* Customer Name & Table Row (Zero Dine In / Take Away toggle) */}
      <div className="grid grid-cols-[1fr_112px] gap-2.5">
        <div>
          <label
            htmlFor="pos-order-customer"
            className="block text-xs font-semibold text-text-secondary mb-1"
          >
            Customer Name
          </label>
          <input
            id="pos-order-customer"
            type="text"
            maxLength={60}
            value={customerNameDraft}
            readOnly={!isUnpaid}
            onChange={(e) => setCustomerNameDraft(e.target.value)}
            onBlur={() => handleMetadataBlurOrSave(customerNameDraft, tableCodeDraft)}
            className={[
              'w-full h-10 rounded-sm border px-3 text-sm font-medium text-text-primary',
              isUnpaid
                ? 'border-border-strong bg-surface'
                : 'border-border-subtle bg-surface-subtle text-text-secondary',
            ].join(' ')}
          />
        </div>
        <div>
          <label
            htmlFor="pos-order-table"
            className="block text-xs font-semibold text-text-secondary mb-1"
          >
            Table
          </label>
          {isUnpaid ? (
            <select
              id="pos-order-table"
              value={tableCodeDraft}
              onChange={(e) => {
                const next = e.target.value;
                setTableCodeDraft(next);
                handleMetadataBlurOrSave(customerNameDraft, next);
              }}
              className="w-full h-10 rounded-sm border border-border-strong bg-surface px-2.5 text-sm font-semibold text-text-primary cursor-pointer"
            >
              {order.table_code === 'COUNTER' ? (
                <option value="COUNTER" disabled>
                  Counter (Legacy)
                </option>
              ) : null}
              {allTableOptions.map((code) => (
                <option key={code} value={code}>
                  {formatDestination(code)}
                </option>
              ))}
            </select>
          ) : (
            <input
              id="pos-order-table"
              type="text"
              readOnly
              value={formatDestination(order.table_code)}
              className="w-full h-10 rounded-sm border border-border-subtle bg-surface-subtle px-2.5 text-sm font-semibold text-text-secondary"
            />
          )}
        </div>
      </div>

      {/* Order Items List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
            Order List
          </h3>
          {isUnpaid ? (
            <button
              type="button"
              onClick={onSwitchToCatalog}
              className="text-xs font-semibold text-accent-text hover:underline cursor-pointer"
            >
              + Add / Edit Items
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-text-muted">
              <Lock className="w-3 h-3" aria-hidden="true" />
              Locked (Paid)
            </span>
          )}
        </div>

        {itemEditHint ? (
          <p role="alert" className="text-xs font-medium text-status-warning-text bg-status-warning-bg border border-status-warning-border rounded-sm px-2.5 py-1.5">
            {itemEditHint}
          </p>
        ) : null}

        <ul className="space-y-2 max-h-[240px] overflow-y-auto pr-1">
          {order.items.map((item) => {
            const thumbUrl = productImageById.get(item.product_id) ?? null;
            return (
              <li
                key={item.id}
                data-testid={`receipt-item-${item.id}`}
                className="rounded-md border border-border-subtle bg-surface p-2.5 flex items-start gap-2.5"
              >
                <div className="w-12 h-12 rounded-sm bg-surface-subtle overflow-hidden shrink-0 flex items-center justify-center p-1">
                  {thumbUrl ? (
                    <img
                      src={thumbUrl}
                      alt={item.product_name_snapshot}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <span className="text-[10px] font-semibold text-text-muted">Item</span>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-text-primary leading-snug">
                      {item.product_name_snapshot}
                    </p>
                    <span className="font-mono text-xs font-bold text-text-primary tabular-nums shrink-0">
                      {formatIdr(item.line_subtotal_idr)}
                    </span>
                  </div>

                  <p className="text-[11px] text-text-muted font-mono tabular-nums mt-0.5">
                    {formatIdr(item.unit_total_idr)} × {item.quantity}
                  </p>

                  {item.options_snapshot_json.length > 0 ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {item.options_snapshot_json.map((opt) => (
                        <span
                          key={opt.option_id}
                          className="rounded-sm bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-text-secondary"
                        >
                          {opt.option_name}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {item.optional_request ? (
                    <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-accent-text">
                      <FileText className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{item.optional_request}</span>
                    </p>
                  ) : null}

                  {isUnpaid ? (
                    <div className="mt-2 flex items-center justify-between">
                      <div className="inline-flex items-center rounded-sm border border-border-subtle bg-surface-subtle">
                        <button
                          type="button"
                          disabled={submitting}
                          aria-label={`Decrease quantity of ${item.product_name_snapshot}`}
                          onClick={() => handleAdjustItemQty(item.id, item.quantity - 1)}
                          className="w-7 h-7 inline-flex items-center justify-center text-text-primary hover:bg-surface cursor-pointer disabled:opacity-50"
                        >
                          <Minus className="w-3 h-3" aria-hidden="true" />
                        </button>
                        <span
                          data-testid={`receipt-item-qty-${item.id}`}
                          className="w-7 text-center text-xs font-bold tabular-nums"
                        >
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={submitting || item.quantity >= 20}
                          aria-label={`Increase quantity of ${item.product_name_snapshot}`}
                          onClick={() => handleAdjustItemQty(item.id, item.quantity + 1)}
                          className="w-7 h-7 inline-flex items-center justify-center text-text-primary hover:bg-surface cursor-pointer disabled:opacity-50"
                        >
                          <Plus className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={submitting}
                        aria-label={`Remove ${item.product_name_snapshot}`}
                        onClick={() => handleRemoveItem(item.id)}
                        className="w-7 h-7 inline-flex items-center justify-center rounded-sm text-status-danger-text hover:bg-status-danger-bg cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Unpaid Coupon Switcher */}
      {isUnpaid ? (
        <PosCouponPicker
          selectId="pos-order-coupon"
          label="Coupon Code"
          selectedCode={order.coupon_code_snapshot}
          activeCoupons={activeCoupons}
          subtotalIdr={order.subtotal_idr}
          cartItems={orderCartItemsForCoupon}
          disabled={submitting}
          onChangeCode={handleCouponChange}
        />
      ) : null}

      {/* Live Receipt Totals Breakdown */}
      <dl className="rounded-md bg-surface-subtle p-3 space-y-1.5 text-xs tabular-nums">
        <div className="flex justify-between text-text-secondary">
          <dt>Subtotal</dt>
          <dd data-testid="receipt-subtotal" className="font-semibold text-text-primary">
            {formatIdr(previewTotals.subtotal_idr)}
          </dd>
        </div>
        {previewTotals.discount_idr > 0 ? (
          <div className="flex justify-between text-status-success-text">
            <dt>Discount ({order.coupon_code_snapshot})</dt>
            <dd data-testid="receipt-discount" className="font-semibold">
              -{formatIdr(previewTotals.discount_idr)}
            </dd>
          </div>
        ) : null}
        <div className="flex justify-between text-text-secondary">
          <dt>Service Charge</dt>
          <dd data-testid="receipt-service-charge" className="font-semibold text-text-primary">
            {formatIdr(previewTotals.service_charge_idr)}
          </dd>
        </div>
        <div className="flex justify-between text-text-secondary">
          <dt>Tax 11%</dt>
          <dd data-testid="receipt-tax" className="font-semibold text-text-primary">
            {formatIdr(previewTotals.tax_idr)}
          </dd>
        </div>
        {(isUnpaid && paymentMethod === 'CASH' && dibuletin) ||
        previewTotals.rounding_adjustment_idr > 0 ? (
          <div className="flex justify-between text-status-info-text">
            <dt>Pembulatan (Dibuletin)</dt>
            <dd data-testid="receipt-rounding" className="font-semibold">
              +{formatIdr(previewTotals.rounding_adjustment_idr)}
            </dd>
          </div>
        ) : null}
        {previewTotals.unique_payment_code_idr > 0 ? (
          <div className="flex justify-between text-accent-text">
            <dt>
              Unique Payment Code (#{formatUniqueCodePadded(previewTotals.unique_payment_code_idr)})
            </dt>
            <dd data-testid="receipt-unique-payment-code" className="font-semibold">
              +{formatIdr(previewTotals.unique_payment_code_idr)}
            </dd>
          </div>
        ) : null}
        <div className="flex justify-between items-baseline pt-2 border-t border-border-subtle text-sm font-bold text-text-primary">
          <dt>{previewTotals.unique_payment_code_idr > 0 ? 'Total Payable' : 'Grand Total'}</dt>
          <dd data-testid="receipt-grand-total" className="font-mono text-lg">
            <PayableIdrAmount
              amount={previewTotals.final_total_idr}
              highlightLast3={previewTotals.unique_payment_code_idr > 0}
            />
          </dd>
        </div>
      </dl>

      {/* === Payment Settlement Controls (WAITING_PAYMENT Only) === */}
      {isUnpaid ? (
        <div className="space-y-3 pt-1 border-t border-border-subtle">
          <label className="flex items-start gap-2.5 rounded-md border border-border-strong bg-surface p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={availabilityConfirmed}
              onChange={(e) => setAvailabilityConfirmed(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[var(--color-storm-green)] cursor-pointer shrink-0"
            />
            <span className="text-xs font-medium text-text-primary leading-snug">
              I have confirmed item availability face-to-face with the customer
            </span>
          </label>

          <div
            role="group"
            aria-label="Settlement payment method"
            className="grid grid-cols-2 gap-2"
          >
            <button
              type="button"
              aria-pressed={paymentMethod === 'QR'}
              onClick={() => {
                setPaymentMethod('QR');
                setDibuletin(false);
                setCashReceivedInput('');
              }}
              className={[
                'min-h-[42px] rounded-sm border px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer',
                paymentMethod === 'QR'
                  ? 'bg-storm-green text-text-inverse border-storm-green'
                  : 'bg-surface text-text-primary border-border-strong hover:bg-surface-subtle',
              ].join(' ')}
            >
              <QrCode className="w-4 h-4" aria-hidden="true" />
              <span>QRIS (Exact)</span>
            </button>

            <button
              type="button"
              aria-pressed={paymentMethod === 'CASH'}
              onClick={() => {
                setPaymentMethod('CASH');
                setCashReceivedInput('');
              }}
              className={[
                'min-h-[42px] rounded-sm border px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer',
                paymentMethod === 'CASH'
                  ? 'bg-storm-green text-text-inverse border-storm-green'
                  : 'bg-surface text-text-primary border-border-strong hover:bg-surface-subtle',
              ].join(' ')}
            >
              <Banknote className="w-4 h-4" aria-hidden="true" />
              <span>Cash</span>
            </button>
          </div>

          {paymentMethod === 'QR' ? (
            <div>
              <label
                htmlFor="pos-qris-ref"
                className="block text-xs font-semibold text-text-secondary mb-1"
              >
                QRIS Reference Note (Optional)
              </label>
              <input
                id="pos-qris-ref"
                type="text"
                maxLength={64}
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                placeholder="e.g. QRIS-REF-8821"
                className="w-full h-10 rounded-sm border border-border-strong bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted"
              />
            </div>
          ) : (
            <div className="space-y-3">
              {/* Dibuletin Rp 500 Round-Up Toggle */}
              <div className="rounded-md border border-border-subtle bg-surface-subtle/60 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text-primary">
                    Dibuletin (Round up Rp 500)
                  </span>
                  <span className="font-mono text-xs font-semibold text-accent-text tabular-nums">
                    +{formatIdr(dibuletinDeltaPreview)}
                  </span>
                </div>
                <div
                  role="group"
                  aria-label="Dibuletin Rp 500 rounding"
                  className="grid grid-cols-2 gap-1.5"
                >
                  <button
                    type="button"
                    aria-pressed={!dibuletin}
                    onClick={() => setDibuletin(false)}
                    className={[
                      'min-h-[36px] rounded-sm border px-2.5 text-xs font-semibold transition-colors duration-150 cursor-pointer',
                      !dibuletin
                        ? 'bg-storm-green text-text-inverse border-storm-green'
                        : 'bg-surface text-text-primary border-border-strong hover:bg-surface-subtle',
                    ].join(' ')}
                  >
                    No (Exact)
                  </button>
                  <button
                    type="button"
                    aria-pressed={dibuletin}
                    onClick={() => setDibuletin(true)}
                    className={[
                      'min-h-[36px] rounded-sm border px-2.5 text-xs font-semibold tabular-nums transition-colors duration-150 cursor-pointer',
                      dibuletin
                        ? 'bg-storm-green text-text-inverse border-storm-green'
                        : 'bg-surface text-text-primary border-border-strong hover:bg-surface-subtle',
                    ].join(' ')}
                  >
                    Yes (+{formatIdr(dibuletinDeltaPreview)})
                  </button>
                </div>
              </div>

              {/* Quick Denomination Chips + Manual Cash Received Input */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="pos-cash-received"
                    className="text-xs font-semibold text-text-primary"
                  >
                    Cash Received (IDR)
                  </label>
                  <span className="text-[11px] text-text-muted">Manual entry required</span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {quickCashValues.map((amount) => (
                    <button
                      key={amount}
                      type="button"
                      onClick={() => setCashReceivedInput(String(amount))}
                      className="rounded-full border border-border-strong bg-surface px-2.5 py-1 text-[11px] font-semibold text-text-primary hover:bg-surface-subtle tabular-nums cursor-pointer"
                    >
                      {amount === previewTotals.final_total_idr
                        ? `Exact (${formatIdr(amount)})`
                        : formatIdr(amount)}
                    </button>
                  ))}
                </div>

                <div className="relative">
                  <span className="font-mono text-sm font-semibold text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
                    Rp
                  </span>
                  <input
                    id="pos-cash-received"
                    type="text"
                    inputMode="numeric"
                    value={cashReceivedInput}
                    onChange={(e) => {
                      const digitsOnly = e.target.value.replace(/[^0-9]/g, '');
                      setCashReceivedInput(digitsOnly);
                    }}
                    placeholder="Enter cash received..."
                    aria-invalid={cashInsufficient}
                    className={[
                      'w-full h-11 rounded-sm border bg-surface pl-10 pr-3 font-mono text-sm font-bold text-text-primary tabular-nums placeholder:font-sans placeholder:font-normal placeholder:text-text-muted',
                      cashInsufficient ? 'border-status-danger-text' : 'border-border-strong',
                    ].join(' ')}
                  />
                </div>

                {cashInsufficient ? (
                  <p className="text-xs font-medium text-status-danger-text tabular-nums">
                    Cash received must be at least {formatIdr(previewTotals.final_total_idr)}.
                  </p>
                ) : null}
              </div>

              {/* Change Due & Rupiah Denomination Breakdown */}
              {changeBreakdown ? (
                <div className="rounded-md border border-status-info-border bg-status-info-bg p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-status-info-text">Change Due</span>
                    <span
                      data-testid="cash-change-due"
                      className="font-mono text-base font-bold text-text-primary tabular-nums"
                    >
                      {formatIdr(changeBreakdown.change_idr)}
                    </span>
                  </div>

                  {changeBreakdown.change_idr === 0 ? (
                    <p className="text-xs font-medium text-status-info-text">
                      Exact cash received — no change due.
                    </p>
                  ) : (
                    <div
                      data-testid="change-denominations"
                      className="flex flex-wrap gap-1.5"
                    >
                      {changeBreakdown.denominations.map((item) => (
                        <span
                          key={item.denomination}
                          className="inline-flex items-center rounded-sm border border-border-strong bg-surface px-2 py-0.5 font-mono text-[11px] font-bold text-text-primary tabular-nums"
                        >
                          {item.count}× {formatIdr(item.denomination)}
                        </span>
                      ))}
                    </div>
                  )}

                  {changeBreakdown.unbreakable_remainder_idr > 0 ? (
                    <p
                      data-testid="unbreakable-remainder"
                      className="inline-flex items-center gap-1.5 rounded-sm bg-status-warning-bg border border-status-warning-border px-2 py-1 text-[11px] font-semibold text-status-warning-text tabular-nums"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        Remainder &lt; Rp 100: {formatIdr(changeBreakdown.unbreakable_remainder_idr)}
                      </span>
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}

          <Button
            variant="highlight"
            size="lg"
            fullWidth
            loading={submitting}
            disabled={!canVerifyPayment}
            onClick={handleSubmitVerification}
          >
            Verify Payment &amp; Print Receipt
          </Button>

          <button
            type="button"
            disabled={submitting}
            onClick={() => setCancelModalOpen(true)}
            className="w-full min-h-[38px] rounded-sm text-xs font-semibold text-status-danger-text hover:bg-status-danger-bg transition-colors duration-150 cursor-pointer disabled:opacity-50"
          >
            Cancel Unpaid Order
          </button>
        </div>
      ) : null}

      {/* === Paid / Fulfillment Controls === */}
      {order.payment_status === 'PAID' ? (
        <div className="space-y-2.5 pt-1 border-t border-border-subtle">
          {order.invoice ? (
            <dl className="rounded-md border border-border-subtle bg-surface p-3 space-y-1 text-xs tabular-nums">
              <div className="flex justify-between">
                <dt className="text-text-secondary">Payment Method</dt>
                <dd className="font-semibold text-text-primary">{order.invoice.payment_method}</dd>
              </div>
              {order.invoice.payment_method === 'CASH' &&
              order.invoice.cash_received_idr !== null ? (
                <>
                  <div className="flex justify-between">
                    <dt className="text-text-secondary">Cash Tendered</dt>
                    <dd className="font-mono font-semibold text-text-primary">
                      {formatIdr(order.invoice.cash_received_idr)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-text-secondary">Change Due</dt>
                    <dd className="font-mono font-semibold text-text-primary">
                      {formatIdr(order.invoice.cash_change_idr ?? 0)}
                    </dd>
                  </div>
                </>
              ) : null}
            </dl>
          ) : null}

          <div className="grid grid-cols-1 gap-2">
            {nextStep ? (
              <Button
                variant="highlight"
                size="lg"
                fullWidth
                loading={submitting}
                onClick={() => void onTransitionStatus(order.id, nextStep.nextStatus)}
                leftIcon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
              >
                {nextStep.label}
              </Button>
            ) : null}

            {/* Thermal receipt is available only in the Paid / Queue tab (PAID). */}
            {order.order_status === 'PAID' ? (
              <Button
                variant="secondary"
                size="md"
                fullWidth
                onClick={() => onOpenReceipt(order)}
                leftIcon={<Printer className="w-4 h-4" aria-hidden="true" />}
              >
                View / Print Thermal Receipt
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {order.order_status === 'CANCELLED' ? (
        <div className="rounded-md border border-status-danger-border bg-status-danger-bg p-3 text-xs text-status-danger-text">
          <p className="font-semibold">Order Cancelled</p>
          {order.cancel_reason ? <p className="mt-0.5">{order.cancel_reason}</p> : null}
        </div>
      ) : null}

      {/* Cancel Unpaid Order Modal */}
      <Modal
        open={cancelModalOpen}
        onClose={() => setCancelModalOpen(false)}
        title={`Cancel ${order.slip_code}`}
        description="Cancelling an unpaid order releases any reserved coupon quota and logs an immutable audit entry."
        maxWidthClass="max-w-[420px]"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelModalOpen(false)}>
              Keep Order
            </Button>
            <Button variant="destructive" loading={submitting} onClick={handleConfirmCancel}>
              Confirm Cancellation
            </Button>
          </>
        }
      >
        <div className="space-y-2">
          <label
            htmlFor="cancel-order-reason"
            className="block text-sm font-semibold text-text-primary"
          >
            Cancellation Reason
          </label>
          <input
            id="cancel-order-reason"
            type="text"
            maxLength={200}
            value={cancelReason}
            onChange={(e) => {
              setCancelReason(e.target.value);
              if (cancelReasonError) setCancelReasonError(null);
            }}
            placeholder="e.g. Customer changed mind at counter"
            className="w-full h-11 rounded-sm border border-border-strong bg-surface px-3 text-sm text-text-primary"
          />
          {cancelReasonError ? (
            <p className="text-xs font-medium text-status-danger-text">{cancelReasonError}</p>
          ) : null}
        </div>
      </Modal>
    </aside>
  );
}
