import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Banknote,
  Minus,
  Pencil,
  Plus,
  QrCode,
  ShoppingBag,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  calculateCouponDiscountIdr,
  calculateOrderTotals,
  DEFAULT_SERVICE_CHARGE_IDR,
  evaluateCouponConditions,
  formatIdr,
  type CouponConditionCartItem,
  type CouponDto,
  type MenuResponse,
  type OrderDto,
  type PaymentMethod,
  type ProductDto,
  type TableDto,
  type UnavailableItem,
} from '@starsglu/contracts';
import { ApiClientError, apiFetch } from '../../shared/apiClient';
import { Button, EmptyState, ErrorBanner } from '../../shared/components';
import { CustomerShell } from '../../shared/shells';
import { useGuestCart, type AddCartItemInput, type GuestCartItem } from './cartStore';
import { CheckoutSlipModal } from './CheckoutSlipModal';
import { CouponPickerModal } from './CouponPickerModal';
import { OutOfStockPromptModal } from './OutOfStockPromptModal';
import { ProductDetailDrawer } from './ProductDetailDrawer';

const FALLBACK_TABLES: TableDto[] = Array.from({ length: 20 }, (_, idx) => {
  const code = `T${String(idx + 1).padStart(2, '0')}`;
  return {
    id: `fallback-${code}`,
    table_code: code,
    is_active: true,
  };
});

export function CheckoutPage() {
  const navigate = useNavigate();
  const {
    items,
    tableCode,
    customerName,
    couponCode,
    subtotalIdr,
    itemCount,
    addItem,
    updateItem,
    updateQuantity,
    removeItem,
    removeUnavailableProducts,
    setTableCode,
    setCustomerName,
    setCouponCode,
    clearCart,
  } = useGuestCart();

  const [tables, setTables] = useState<TableDto[]>(FALLBACK_TABLES);
  const [menuProducts, setMenuProducts] = useState<ProductDto[]>([]);
  const [serviceChargeIdr, setServiceChargeIdr] = useState<number>(DEFAULT_SERVICE_CHARGE_IDR);
  const [activeCoupons, setActiveCoupons] = useState<CouponDto[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('QR');

  const [tableError, setTableError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [availabilityConfirmed, setAvailabilityConfirmed] = useState(false);
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<{
    message: string;
    tone: 'danger' | 'warning';
  } | null>(null);

  const [couponModalOpen, setCouponModalOpen] = useState(false);
  const [editingCartItem, setEditingCartItem] = useState<GuestCartItem | null>(null);
  const [editingProduct, setEditingProduct] = useState<ProductDto | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [unavailableItems, setUnavailableItems] = useState<UnavailableItem[]>([]);
  const [stockModalOpen, setStockModalOpen] = useState(false);
  const [submittedOrder, setSubmittedOrder] = useState<OrderDto | null>(null);

  const loadCheckoutMetadata = useCallback(async () => {
    try {
      const [menuRes, couponsRes] = await Promise.all([
        apiFetch<MenuResponse>('/api/v1/menu'),
        apiFetch<CouponDto[]>('/api/v1/coupons/active'),
      ]);
      const activeTables = menuRes.tables.filter(
        (t) => t.is_active && t.table_code !== 'COUNTER' && t.table_code !== 'TAKE_AWAY',
      );
      if (activeTables.length > 0) {
        setTables(activeTables);
      }
      setMenuProducts(menuRes.products);
      setServiceChargeIdr(menuRes.service_charge_idr ?? DEFAULT_SERVICE_CHARGE_IDR);
      setActiveCoupons(couponsRes);
    } catch {
      // Keep fallback table list and allow retry on submit
    }
  }, []);

  useEffect(() => {
    void loadCheckoutMetadata();
  }, [loadCheckoutMetadata]);

  const productCategoryIdMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const product of menuProducts) {
      map.set(product.id, product.category_id);
    }
    return map;
  }, [menuProducts]);

  const cartItemsForCoupon: CouponConditionCartItem[] = useMemo(
    () =>
      items.map((item) => ({
        product_id: item.productId,
        category_id: productCategoryIdMap.get(item.productId) ?? null,
        category_name: item.categoryName,
        quantity: item.quantity,
      })),
    [items, productCategoryIdMap],
  );

  const appliedCoupon = useMemo(() => {
    if (!couponCode) return null;
    return activeCoupons.find((c) => c.code === couponCode) ?? null;
  }, [activeCoupons, couponCode]);

  const appliedCouponConditionsEval = useMemo(
    () => evaluateCouponConditions(appliedCoupon?.conditions_json, cartItemsForCoupon),
    [appliedCoupon, cartItemsForCoupon],
  );

  const discountIdr = useMemo(() => {
    if (!appliedCouponConditionsEval.eligible) return 0;
    return calculateCouponDiscountIdr(subtotalIdr, appliedCoupon);
  }, [subtotalIdr, appliedCoupon, appliedCouponConditionsEval.eligible]);

  const totals = useMemo(
    () => calculateOrderTotals(subtotalIdr, discountIdr, paymentMethod, false, serviceChargeIdr),
    [subtotalIdr, discountIdr, paymentMethod, serviceChargeIdr],
  );

  const couponBelowMin =
    Boolean(appliedCoupon) && subtotalIdr < (appliedCoupon?.min_subtotal_idr ?? 0);

  const handleApplyCoupon = (coupon: CouponDto) => {
    setActiveCoupons((prev) => {
      const exists = prev.some((c) => c.id === coupon.id);
      return exists ? prev.map((c) => (c.id === coupon.id ? coupon : c)) : [coupon, ...prev];
    });
    setCouponCode(coupon.code);
    setSubmitError(null);
  };

  const handleRemoveCoupon = () => {
    setCouponCode(null);
    setSubmitError(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitError(null);

    const normalizedTable = tableCode?.trim().toUpperCase() ?? '';
    const trimmedName = customerName.trim();

    let hasFieldError = false;
    if (!normalizedTable) {
      setTableError('Please select your table (T01–T20).');
      hasFieldError = true;
    } else {
      setTableError(null);
    }

    if (!trimmedName || trimmedName.length > 60) {
      setNameError('Please enter your name (1–60 characters).');
      hasFieldError = true;
    } else {
      setNameError(null);
    }

    if (!availabilityConfirmed) {
      setAvailabilityError('Please confirm item availability before submitting your order.');
      hasFieldError = true;
    } else {
      setAvailabilityError(null);
    }

    if (hasFieldError || items.length === 0) {
      return;
    }

    setSubmitting(true);
    try {
      const idempotencyKey = crypto.randomUUID();
      const created = await apiFetch<OrderDto>('/api/v1/orders', {
        method: 'POST',
        headers: {
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          table_code: normalizedTable,
          customer_name: trimmedName,
          payment_method: paymentMethod,
          coupon_code: couponCode ?? null,
          items: items.map((item) => ({
            product_id: item.productId,
            option_ids: item.selectedOptions.map((opt) => opt.optionId),
            quantity: item.quantity,
            optional_request: item.optionalRequest,
          })),
        }),
      });

      setSubmittedOrder(created);
      clearCart();
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'ITEM_SOLD_OUT') {
          const rawUnavailable = err.details?.unavailable_items;
          setUnavailableItems(
            Array.isArray(rawUnavailable) ? (rawUnavailable as UnavailableItem[]) : [],
          );
          setStockModalOpen(true);
        } else if (err.status === 429) {
          setSubmitError({
            tone: 'warning',
            message: err.message,
          });
        } else {
          setSubmitError({
            tone: 'danger',
            message: err.message,
          });
        }
      } else {
        setSubmitError({
          tone: 'danger',
          message: err instanceof Error ? err.message : 'Unable to submit order. Please try again.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenEditCartItem = (cartItem: GuestCartItem) => {
    const matchedProduct = menuProducts.find((p) => p.id === cartItem.productId) ?? {
      id: cartItem.productId,
      category_id: cartItem.productId,
      category_name: cartItem.categoryName,
      name: cartItem.productName,
      description: '',
      price_idr: cartItem.basePriceIdr,
      image_key: null,
      image_url: cartItem.imageUrl,
      is_available: true,
      archived_at: null,
      option_groups: [],
    };
    setEditingCartItem(cartItem);
    setEditingProduct(matchedProduct);
  };

  const handleSaveEditedCartItem = (targetCartItemId: string, updated: AddCartItemInput) => {
    updateItem(targetCartItemId, updated);
  };

  const handleRemoveSoldOutAndContinue = () => {
    const blockedIds = unavailableItems.map((u) => u.product_id);
    removeUnavailableProducts(blockedIds);
    setStockModalOpen(false);
    setUnavailableItems([]);
  };

  if (items.length === 0 && !submittedOrder) {
    return (
      <CustomerShell variant="narrow">
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-[-0.02em] text-text-primary">
              Checkout
            </h1>
          </div>

          <EmptyState
            icon={<ShoppingBag className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />}
            title="Your cart is empty"
            description="Browse our freshly brewed coffee, matcha, and pastries to build your order."
            actionLabel="Back to Menu"
            actionTo="/menu"
          />
        </div>
      </CustomerShell>
    );
  }

  return (
    <CustomerShell variant="narrow">
      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-5 pb-6">
        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-[-0.02em] text-text-primary">
              Checkout
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              Review your items, confirm your table, and create your counter payment slip.
            </p>
          </div>

          <Link
            to="/menu"
            className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-md text-sm font-semibold text-accent-text hover:bg-vivid-cyan-100 transition-colors duration-150"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
            <span>Back to Menu</span>
          </Link>
        </div>

        {submitError ? (
          <ErrorBanner
            tone={submitError.tone}
            title={
              submitError.tone === 'warning'
                ? 'Active unpaid order limit reached'
                : 'Could not place order'
            }
            message={submitError.message}
            onDismiss={() => setSubmitError(null)}
          />
        ) : null}

        {/* Itemized Order Summary */}
        <section
          aria-labelledby="checkout-summary-heading"
          className="rounded-[16px] bg-surface border border-border-subtle p-4 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="checkout-summary-heading"
              className="font-display text-lg font-semibold text-text-primary"
            >
              Order Summary
            </h2>
            <span className="inline-flex items-center rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-text-secondary tabular-nums">
              {itemCount} {itemCount === 1 ? 'item' : 'items'}
            </span>
          </div>

          <ul className="divide-y divide-border-subtle" aria-label="Cart items">
            {items.map((item) => (
              <li
                key={item.cartItemId}
                data-testid={`checkout-item-${item.productId}`}
                className="py-3.5 first:pt-1 last:pb-1 flex items-start gap-3"
              >
                <div className="w-14 h-14 rounded-[12px] bg-surface-subtle overflow-hidden shrink-0 border border-border-subtle">
                  <img
                    src={item.imageUrl ?? '/images/cappuccino-latte.svg'}
                    alt={item.productName}
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-display text-[15px] font-semibold text-text-primary leading-snug">
                      {item.productName}
                    </h3>
                    <span className="font-sans text-sm font-bold text-text-primary tabular-nums whitespace-nowrap">
                      {formatIdr(item.unitTotalIdr * item.quantity)}
                    </span>
                  </div>

                  {item.selectedOptions.length > 0 ? (
                    <p className="text-xs text-text-secondary">
                      {item.selectedOptions.map((o) => o.optionName).join(' · ')}
                    </p>
                  ) : null}

                  {item.optionalRequest ? (
                    <p className="text-xs text-text-muted">Note: {item.optionalRequest}</p>
                  ) : null}

                  <div className="pt-1.5 flex items-center justify-between gap-2">
                    <div className="inline-flex items-center rounded-md border border-border-subtle bg-surface">
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.cartItemId, item.quantity - 1)}
                        aria-label={`Decrease ${item.productName} quantity`}
                        className="w-8 h-8 inline-flex items-center justify-center text-text-secondary hover:bg-surface-subtle hover:text-text-primary rounded-l-md cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                      </button>
                      <span className="w-7 text-center text-xs font-bold text-text-primary tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.cartItemId, item.quantity + 1)}
                        disabled={item.quantity >= 20}
                        aria-label={`Increase ${item.productName} quantity`}
                        className="w-8 h-8 inline-flex items-center justify-center text-text-secondary hover:bg-surface-subtle hover:text-text-primary rounded-r-md disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      >
                        <Plus className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>

                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`checkout-edit-item-${item.productId}`}
                        onClick={() => handleOpenEditCartItem(item)}
                        aria-label={`Edit ${item.productName}`}
                        className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-sm text-xs font-semibold text-accent-text hover:bg-vivid-cyan-100 transition-colors duration-150 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                        <span>Edit</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => removeItem(item.cartItemId)}
                        aria-label={`Remove ${item.productName}`}
                        className="inline-flex items-center gap-1 min-h-[32px] px-2 rounded-sm text-xs font-medium text-text-muted hover:text-status-danger-text hover:bg-status-danger-bg transition-colors duration-150 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* Table & Guest Details */}
        <section
          aria-labelledby="checkout-guest-heading"
          className="rounded-[16px] bg-surface border border-border-subtle p-4 sm:p-6 space-y-4"
        >
          <h2
            id="checkout-guest-heading"
            className="font-display text-lg font-semibold text-text-primary"
          >
            Table &amp; Guest Details
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="checkout-table-select"
                className="block text-sm font-semibold text-text-primary"
              >
                Table
              </label>
              <select
                id="checkout-table-select"
                value={tableCode ?? ''}
                onChange={(e) => {
                  const next = e.target.value || null;
                  setTableCode(next);
                  if (next) setTableError(null);
                }}
                aria-invalid={Boolean(tableError)}
                aria-describedby={tableError ? 'checkout-table-error' : undefined}
                className={`w-full h-11 rounded-sm bg-surface px-3 text-sm text-text-primary border transition-colors duration-150 cursor-pointer ${
                  tableError ? 'border-status-danger-text' : 'border-border-strong'
                }`}
              >
                <option value="">Select your table</option>
                {tables.map((table) => (
                  <option key={table.id} value={table.table_code}>
                    {table.table_code}
                  </option>
                ))}
              </select>
              {tableError ? (
                <p
                  id="checkout-table-error"
                  role="alert"
                  className="text-xs font-medium text-status-danger-text"
                >
                  {tableError}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="checkout-customer-name"
                className="block text-sm font-semibold text-text-primary"
              >
                Customer Name
              </label>
              <input
                id="checkout-customer-name"
                type="text"
                maxLength={60}
                value={customerName}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  if (e.target.value.trim().length > 0) setNameError(null);
                }}
                placeholder="e.g. Budi"
                aria-invalid={Boolean(nameError)}
                aria-describedby={nameError ? 'checkout-name-error' : undefined}
                className={`w-full h-11 rounded-sm bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted border transition-colors duration-150 ${
                  nameError ? 'border-status-danger-text' : 'border-border-strong'
                }`}
              />
              {nameError ? (
                <p
                  id="checkout-name-error"
                  role="alert"
                  className="text-xs font-medium text-status-danger-text"
                >
                  {nameError}
                </p>
              ) : null}
            </div>
          </div>
        </section>

        {/* Manual Single-Coupon Picker */}
        <section
          aria-labelledby="checkout-coupon-heading"
          className="rounded-[16px] bg-surface border border-border-subtle p-4 sm:p-6 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2
                id="checkout-coupon-heading"
                className="font-display text-lg font-semibold text-text-primary"
              >
                Discount Coupon
              </h2>
              <p className="text-xs text-text-secondary">Optional · Max 1 coupon per order</p>
            </div>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => setCouponModalOpen(true)}
              leftIcon={<Tag className="w-4 h-4 text-accent-text" strokeWidth={1.75} aria-hidden="true" />}
            >
              Browse Coupons
            </Button>
          </div>

          {couponCode ? (
            <div className="space-y-2">
              <div
                data-testid="active-coupon-pill"
                className="inline-flex flex-wrap items-center gap-2 rounded-full bg-vivid-cyan-100 border border-status-info-border pl-3 pr-1.5 py-1 text-xs font-semibold text-text-primary"
              >
                <Tag className="w-3.5 h-3.5 text-accent-text" strokeWidth={2} aria-hidden="true" />
                <span className="font-mono font-bold text-storm-green">{couponCode}</span>
                {discountIdr > 0 ? (
                  <span className="text-accent-text tabular-nums">
                    ({formatIdr(-discountIdr)})
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={handleRemoveCoupon}
                  aria-label="Remove coupon"
                  className="w-6 h-6 rounded-full inline-flex items-center justify-center text-text-secondary hover:bg-surface hover:text-status-danger-text cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                </button>
              </div>

              {couponBelowMin && appliedCoupon ? (
                <p className="text-xs font-medium text-status-warning-text tabular-nums">
                  Minimum spend for {appliedCoupon.code} is{' '}
                  {formatIdr(appliedCoupon.min_subtotal_idr)}. Discount currently Rp 0.
                </p>
              ) : null}

              {appliedCoupon && !appliedCouponConditionsEval.eligible ? (
                <p
                  data-testid="active-coupon-condition-warning"
                  className="text-xs font-medium text-status-warning-text tabular-nums"
                >
                  {appliedCoupon.code} requires:{' '}
                  {appliedCouponConditionsEval.unmet_conditions
                    .map((u) => `min ${u.required_qty}× ${u.target_label} (have ${u.current_qty})`)
                    .join(', ')}
                  .
                </p>
              ) : null}

              {appliedCoupon?.terms_description ? (
                <p className="text-xs text-text-secondary">{appliedCoupon.terms_description}</p>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-text-muted">No coupon applied.</p>
          )}
        </section>

        {/* Payment Method Selector */}
        <section
          aria-labelledby="checkout-payment-heading"
          className="rounded-[16px] bg-surface border border-border-subtle p-4 sm:p-6 space-y-3"
        >
          <fieldset className="space-y-3">
            <legend
              id="checkout-payment-heading"
              className="font-display text-lg font-semibold text-text-primary"
            >
              Payment Method
            </legend>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                {
                  value: 'QR' as const,
                  title: 'QRIS (Static QR)',
                  subtitle: 'Scan static QRIS at the counter',
                  icon: QrCode,
                },
                {
                  value: 'CASH' as const,
                  title: 'Cash',
                  subtitle: 'Pay cash at the cashier counter',
                  icon: Banknote,
                },
              ].map((method) => {
                const selected = paymentMethod === method.value;
                const Icon = method.icon;
                return (
                  <label
                    key={method.value}
                    className={`relative flex items-start gap-3 rounded-[14px] border p-4 cursor-pointer transition-colors duration-150 ${
                      selected
                        ? 'border-storm-green bg-vivid-cyan-100/60'
                        : 'border-border-subtle bg-surface hover:border-storm-green-400'
                    }`}
                  >
                    <input
                      type="radio"
                      name="payment_method"
                      value={method.value}
                      checked={selected}
                      onChange={() => setPaymentMethod(method.value)}
                      className="sr-only"
                    />

                    <span
                      aria-hidden="true"
                      className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                        selected ? 'border-storm-green bg-storm-green' : 'border-border-strong bg-surface'
                      }`}
                    >
                      {selected ? <span className="w-2 h-2 rounded-full bg-vivid-cyan" /> : null}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <Icon
                          className="w-4 h-4 text-storm-green shrink-0"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span className="text-sm font-semibold text-text-primary">
                          {method.title}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-text-secondary">{method.subtitle}</p>
                    </div>
                  </label>
                );
              })}
            </div>
          </fieldset>
        </section>

        {/* Live Integer IDR Breakdown & Confirm CTA */}
        <section
          aria-labelledby="checkout-totals-heading"
          className="rounded-[16px] bg-surface border border-border-subtle p-4 sm:p-6 space-y-4"
        >
          <h2
            id="checkout-totals-heading"
            className="font-display text-lg font-semibold text-text-primary"
          >
            Payment Breakdown
          </h2>

          <dl className="space-y-2.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-secondary">Subtotal</dt>
              <dd
                data-testid="checkout-subtotal"
                className="font-semibold text-text-primary tabular-nums"
              >
                {formatIdr(totals.subtotal_idr)}
              </dd>
            </div>

            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-secondary">
                Discount{appliedCoupon && totals.discount_idr > 0 ? ` (${appliedCoupon.code})` : ''}
              </dt>
              <dd
                data-testid="checkout-discount"
                className={`font-semibold tabular-nums ${
                  totals.discount_idr > 0 ? 'text-status-success-text' : 'text-text-secondary'
                }`}
              >
                {totals.discount_idr > 0 ? formatIdr(-totals.discount_idr) : formatIdr(0)}
              </dd>
            </div>

            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-secondary">Service Charge</dt>
              <dd
                data-testid="checkout-service-charge"
                className="font-semibold text-text-primary tabular-nums"
              >
                {formatIdr(totals.service_charge_idr)}
              </dd>
            </div>

            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-secondary">Tax 11%</dt>
              <dd
                data-testid="checkout-tax"
                className="font-semibold text-text-primary tabular-nums"
              >
                {formatIdr(totals.tax_idr)}
              </dd>
            </div>

            <div className="pt-3 border-t border-border-subtle flex items-center justify-between gap-2">
              <dt className="font-display text-base font-bold text-text-primary">Total</dt>
              <dd
                data-testid="checkout-total"
                className="font-display text-xl font-bold text-text-primary tabular-nums"
              >
                {formatIdr(totals.final_total_idr)}
              </dd>
            </div>
          </dl>

          <div className="space-y-1.5">
            <label
              data-testid="checkout-availability-notice"
              className="flex items-start gap-3 rounded-[12px] border-2 border-status-danger-border bg-status-danger-bg p-3.5 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={availabilityConfirmed}
                onChange={(e) => {
                  setAvailabilityConfirmed(e.target.checked);
                  if (e.target.checked) setAvailabilityError(null);
                }}
                aria-invalid={Boolean(availabilityError)}
                aria-describedby={availabilityError ? 'checkout-availability-error' : undefined}
                className="mt-0.5 w-4 h-4 accent-[#B42318] cursor-pointer shrink-0"
              />
              <span className="text-xs sm:text-sm font-semibold text-status-danger-text leading-snug">
                I have confirmed item availability with the customer
              </span>
            </label>
            {availabilityError ? (
              <p
                id="checkout-availability-error"
                role="alert"
                className="text-xs font-medium text-status-danger-text"
              >
                {availabilityError}
              </p>
            ) : null}
          </div>

          <Button
            type="submit"
            variant="highlight"
            size="lg"
            fullWidth
            loading={submitting}
            className="tabular-nums"
          >
            Confirm Order — {formatIdr(totals.final_total_idr)}
          </Button>
        </section>
      </form>

      <CouponPickerModal
        open={couponModalOpen}
        onClose={() => setCouponModalOpen(false)}
        subtotalIdr={subtotalIdr}
        cartItems={cartItemsForCoupon}
        appliedCouponCode={couponCode}
        onApplyCoupon={handleApplyCoupon}
        onRemoveCoupon={handleRemoveCoupon}
      />

      <OutOfStockPromptModal
        open={stockModalOpen}
        unavailableItems={unavailableItems}
        onRemoveAndContinue={handleRemoveSoldOutAndContinue}
        onReturnToMenu={() => {
          setStockModalOpen(false);
          navigate('/menu');
        }}
      />

      <CheckoutSlipModal
        order={submittedOrder}
        open={Boolean(submittedOrder)}
        onClose={() => setSubmittedOrder(null)}
      />

      <ProductDetailDrawer
        product={editingProduct}
        editingItem={editingCartItem}
        onClose={() => {
          setEditingProduct(null);
          setEditingCartItem(null);
        }}
        onAddToCart={addItem}
        onSaveEditedItem={handleSaveEditedCartItem}
      />
    </CustomerShell>
  );
}
