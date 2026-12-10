export const RUPIAH_DENOMINATIONS = [
  100_000,
  50_000,
  20_000,
  10_000,
  5_000,
  2_000,
  1_000,
  500,
  200,
  100,
] as const;

export type RupiahDenomination = (typeof RUPIAH_DENOMINATIONS)[number];

export interface DenominationCount {
  denomination: RupiahDenomination;
  count: number;
}

export interface CashChangeBreakdown {
  change_idr: number;
  denominations: DenominationCount[];
  unbreakable_remainder_idr: number;
}

export type PricingPaymentMethod = 'QR' | 'CASH';
export type PricingCouponDiscountType = 'PERCENT' | 'FIXED';

export interface CouponPricingRule {
  discount_type: PricingCouponDiscountType;
  discount_value: number;
  min_subtotal_idr: number;
  max_discount_idr: number | null;
}

export const DEFAULT_SERVICE_CHARGE_IDR = 2_000;
export const QRIS_UNIQUE_CODE_MIN = 1;
export const QRIS_UNIQUE_CODE_MAX = 199;

export interface OrderTotalsBreakdown {
  subtotal_idr: number;
  discount_idr: number;
  service_charge_idr: number;
  taxable_idr: number;
  tax_idr: number;
  pre_rounding_total_idr: number;
  rounding_adjustment_idr: number;
  unique_payment_code_idr: number;
  total_payable_idr: number;
  final_total_idr: number;
}

export interface CouponConditionRuleLike {
  target_type: 'CATEGORY' | 'PRODUCT';
  target_id: string;
  target_label: string;
  min_qty: number;
}

export interface CouponConditionCartItem {
  product_id: string;
  category_id?: string | null;
  category_name?: string | null;
  quantity: number;
}

export interface UnmetCouponCondition {
  target_type: 'CATEGORY' | 'PRODUCT';
  target_id: string;
  target_label: string;
  required_qty: number;
  current_qty: number;
  missing_qty: number;
}

export interface CouponConditionsEvaluation {
  eligible: boolean;
  unmet_conditions: UnmetCouponCondition[];
}

export interface CouponEligibilityInput {
  min_subtotal_idr: number;
  max_uses: number | null;
  used_count: number;
  starts_at: string;
  expires_at: string;
  is_active: boolean;
  conditions_json?: ReadonlyArray<CouponConditionRuleLike> | null;
}

export interface CouponEligibilityEvaluation {
  eligible: boolean;
  reason_code:
    | 'INACTIVE'
    | 'EXPIRED'
    | 'QUOTA_EXHAUSTED'
    | 'MIN_SUBTOTAL'
    | 'CONDITIONS_NOT_MET'
    | null;
  reason_badge: string | null;
  reason_detail: string | null;
  shortfall_idr: number;
  remaining_uses: number | null;
  unmet_conditions: UnmetCouponCondition[];
}

const WIB_TIME_ZONE = 'Asia/Jakarta';
const TAX_RATE_PERCENT = 11;
const DIBULETIN_STEP_IDR = 500;

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer IDR value`);
  }
}

function assertNonNegativeSafeInteger(value: number, label: string): void {
  assertSafeInteger(value, label);
  if (value < 0) {
    throw new RangeError(`${label} must be non-negative`);
  }
}

/** Formats an integer IDR amount as `Rp 69.000` with zero floating-point drift. */
export function formatIdr(amount: number): string {
  assertSafeInteger(amount, 'amount');
  const sign = amount < 0 ? '-' : '';
  const digits = Math.abs(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}Rp ${digits}`;
}

/** Computes greedy Indonesian Rupiah change breakdown and any remainder < Rp 100. */
export function calculateCashChangeDenominations(
  cashReceived: number,
  finalTotal: number,
): CashChangeBreakdown {
  assertNonNegativeSafeInteger(cashReceived, 'cashReceived');
  assertNonNegativeSafeInteger(finalTotal, 'finalTotal');
  if (cashReceived < finalTotal) {
    throw new RangeError('cashReceived must be >= finalTotal');
  }

  const change_idr = cashReceived - finalTotal;
  let remaining = change_idr;
  const denominations: DenominationCount[] = [];

  for (const denomination of RUPIAH_DENOMINATIONS) {
    if (remaining < denomination) continue;
    const count = Math.floor(remaining / denomination);
    denominations.push({ denomination, count });
    remaining -= count * denomination;
  }

  return {
    change_idr,
    denominations,
    unbreakable_remainder_idr: remaining,
  };
}

/**
 * Computes integer IDR coupon discount matching PRD FR-04.
 * Returns 0 when coupon is null or subtotal is below `min_subtotal_idr`.
 */
export function calculateCouponDiscountIdr(
  subtotalIdr: number,
  coupon: CouponPricingRule | null,
): number {
  assertNonNegativeSafeInteger(subtotalIdr, 'subtotalIdr');
  if (!coupon) return 0;

  assertNonNegativeSafeInteger(coupon.discount_value, 'coupon.discount_value');
  assertNonNegativeSafeInteger(coupon.min_subtotal_idr, 'coupon.min_subtotal_idr');
  if (coupon.max_discount_idr !== null) {
    assertNonNegativeSafeInteger(coupon.max_discount_idr, 'coupon.max_discount_idr');
  }

  if (subtotalIdr < coupon.min_subtotal_idr || subtotalIdr === 0) {
    return 0;
  }

  let rawDiscount = 0;
  if (coupon.discount_type === 'PERCENT') {
    rawDiscount = Math.round((subtotalIdr * coupon.discount_value) / 100);
    if (coupon.max_discount_idr !== null) {
      rawDiscount = Math.min(rawDiscount, coupon.max_discount_idr);
    }
  } else {
    rawDiscount = coupon.discount_value;
  }

  return Math.min(subtotalIdr, Math.max(0, rawDiscount));
}

/**
 * Computes optional Cash-only Rp 500 round-up ("Dibuletin") delta per PRD FR-10.
 * Always 0 for QR payments or when `preRoundingTotalIdr` is an exact Rp 500 multiple.
 */
export function calculateDibuletinAdjustmentIdr(
  preRoundingTotalIdr: number,
  paymentMethod: PricingPaymentMethod,
  applyCashRounding: boolean,
): number {
  assertNonNegativeSafeInteger(preRoundingTotalIdr, 'preRoundingTotalIdr');
  if (paymentMethod !== 'CASH' || !applyCashRounding) {
    return 0;
  }
  const remainder = preRoundingTotalIdr % DIBULETIN_STEP_IDR;
  return remainder === 0 ? 0 : DIBULETIN_STEP_IDR - remainder;
}

/**
 * Computes complete integer IDR order totals per Rule B1 + Batch 2.5L #2:
 * `taxable_idr = max(0, subtotal - discount) + serviceChargeIdr`,
 * 11% PB1 tax (`Math.round(taxable * 0.11)`), Cash-only Dibuletin round-up,
 * and QRIS-only daily unique payment code (`1..199`) added exclusively to `total_payable_idr` / `final_total_idr`.
 */
export function calculateOrderTotals(
  subtotalIdr: number,
  discountIdr: number,
  paymentMethod: PricingPaymentMethod,
  applyCashRounding: boolean,
  serviceChargeIdr: number = 0,
  uniquePaymentCodeIdr: number = 0,
): OrderTotalsBreakdown {
  assertNonNegativeSafeInteger(subtotalIdr, 'subtotalIdr');
  assertNonNegativeSafeInteger(discountIdr, 'discountIdr');
  assertNonNegativeSafeInteger(serviceChargeIdr, 'serviceChargeIdr');
  assertNonNegativeSafeInteger(uniquePaymentCodeIdr, 'uniquePaymentCodeIdr');
  if (uniquePaymentCodeIdr > QRIS_UNIQUE_CODE_MAX) {
    throw new RangeError(`uniquePaymentCodeIdr must be <= ${QRIS_UNIQUE_CODE_MAX}`);
  }

  const clampedDiscount = Math.min(subtotalIdr, discountIdr);
  const discountedSubtotal = subtotalIdr - clampedDiscount;
  const taxable_idr = discountedSubtotal + serviceChargeIdr;
  const tax_idr = Math.round((taxable_idr * TAX_RATE_PERCENT) / 100);
  const pre_rounding_total_idr = taxable_idr + tax_idr;
  const rounding_adjustment_idr = calculateDibuletinAdjustmentIdr(
    pre_rounding_total_idr,
    paymentMethod,
    applyCashRounding,
  );
  const effectiveUniqueCodeIdr = paymentMethod === 'QR' ? uniquePaymentCodeIdr : 0;
  const total_payable_idr =
    pre_rounding_total_idr + rounding_adjustment_idr + effectiveUniqueCodeIdr;

  return {
    subtotal_idr: subtotalIdr,
    discount_idr: clampedDiscount,
    service_charge_idr: serviceChargeIdr,
    taxable_idr,
    tax_idr,
    pre_rounding_total_idr,
    rounding_adjustment_idr,
    unique_payment_code_idr: effectiveUniqueCodeIdr,
    total_payable_idr,
    final_total_idr: total_payable_idr,
  };
}

/** Formats a QRIS unique payment code as 3 zero-padded digits (`001`–`199`). */
export function formatUniqueCodePadded(code: number): string {
  assertNonNegativeSafeInteger(code, 'uniquePaymentCode');
  return String(code).padStart(3, '0');
}

/**
 * Evaluates structured coupon T&C combo rules (AND logic across all rules).
 * Each rule requires at least `min_qty` items matching a specific product or category.
 */
export function evaluateCouponConditions(
  conditions: ReadonlyArray<CouponConditionRuleLike> | null | undefined,
  cartItems: ReadonlyArray<CouponConditionCartItem>,
): CouponConditionsEvaluation {
  if (!conditions || conditions.length === 0) {
    return { eligible: true, unmet_conditions: [] };
  }

  const productQty = new Map<string, number>();
  const categoryQtyById = new Map<string, number>();
  const categoryQtyByName = new Map<string, number>();

  for (const item of cartItems) {
    assertNonNegativeSafeInteger(item.quantity, 'item.quantity');
    productQty.set(item.product_id, (productQty.get(item.product_id) ?? 0) + item.quantity);
    if (item.category_id) {
      categoryQtyById.set(
        item.category_id,
        (categoryQtyById.get(item.category_id) ?? 0) + item.quantity,
      );
    }
    if (item.category_name) {
      const key = item.category_name.trim().toLowerCase();
      categoryQtyByName.set(key, (categoryQtyByName.get(key) ?? 0) + item.quantity);
    }
  }

  const unmet_conditions: UnmetCouponCondition[] = [];
  for (const rule of conditions) {
    const requiredQty = Math.max(1, Math.trunc(rule.min_qty));
    const currentQty =
      rule.target_type === 'PRODUCT'
        ? (productQty.get(rule.target_id) ?? 0)
        : (categoryQtyById.get(rule.target_id) ??
          categoryQtyByName.get(rule.target_label.trim().toLowerCase()) ??
          0);

    if (currentQty < requiredQty) {
      unmet_conditions.push({
        target_type: rule.target_type,
        target_id: rule.target_id,
        target_label: rule.target_label,
        required_qty: requiredQty,
        current_qty: currentQty,
        missing_qty: requiredQty - currentQty,
      });
    }
  }

  return {
    eligible: unmet_conditions.length === 0,
    unmet_conditions,
  };
}

/**
 * Evaluates full coupon eligibility (active window, remaining quota, minimum subtotal,
 * and structured T&C combo conditions) for Customer Checkout and Cashier POS pickers.
 */
export function evaluateCouponEligibility(
  coupon: CouponEligibilityInput,
  subtotalIdr: number,
  cartItems: ReadonlyArray<CouponConditionCartItem>,
  nowMs: number = Date.now(),
): CouponEligibilityEvaluation {
  assertNonNegativeSafeInteger(subtotalIdr, 'subtotalIdr');
  const remainingUses =
    coupon.max_uses !== null ? Math.max(0, coupon.max_uses - coupon.used_count) : null;
  const shortfallIdr = Math.max(0, coupon.min_subtotal_idr - subtotalIdr);
  const condEval = evaluateCouponConditions(coupon.conditions_json, cartItems);

  if (!coupon.is_active) {
    return {
      eligible: false,
      reason_code: 'INACTIVE',
      reason_badge: 'Inactive',
      reason_detail: 'This coupon is currently inactive.',
      shortfall_idr: shortfallIdr,
      remaining_uses: remainingUses,
      unmet_conditions: condEval.unmet_conditions,
    };
  }

  const startsMs = Date.parse(coupon.starts_at);
  const expiresMs = Date.parse(coupon.expires_at);
  if (
    (!Number.isNaN(startsMs) && nowMs < startsMs) ||
    (!Number.isNaN(expiresMs) && nowMs > expiresMs)
  ) {
    return {
      eligible: false,
      reason_code: 'EXPIRED',
      reason_badge: 'Expired',
      reason_detail: 'Coupon is outside its valid date window.',
      shortfall_idr: shortfallIdr,
      remaining_uses: remainingUses,
      unmet_conditions: condEval.unmet_conditions,
    };
  }

  if (coupon.max_uses !== null && coupon.used_count >= coupon.max_uses) {
    return {
      eligible: false,
      reason_code: 'QUOTA_EXHAUSTED',
      reason_badge: 'Quota exhausted',
      reason_detail: 'Usage limit reached for this coupon.',
      shortfall_idr: shortfallIdr,
      remaining_uses: 0,
      unmet_conditions: condEval.unmet_conditions,
    };
  }

  if (subtotalIdr < coupon.min_subtotal_idr) {
    return {
      eligible: false,
      reason_code: 'MIN_SUBTOTAL',
      reason_badge: 'Min. spend not met',
      reason_detail: `Add ${formatIdr(shortfallIdr)} more to unlock this coupon.`,
      shortfall_idr: shortfallIdr,
      remaining_uses: remainingUses,
      unmet_conditions: condEval.unmet_conditions,
    };
  }

  if (!condEval.eligible) {
    return {
      eligible: false,
      reason_code: 'CONDITIONS_NOT_MET',
      reason_badge: 'Combo requirements not met',
      reason_detail: `Missing: ${condEval.unmet_conditions
        .map((u) => `${u.missing_qty}× ${u.target_label}`)
        .join(', ')}.`,
      shortfall_idr: 0,
      remaining_uses: remainingUses,
      unmet_conditions: condEval.unmet_conditions,
    };
  }

  return {
    eligible: true,
    reason_code: null,
    reason_badge: null,
    reason_detail: null,
    shortfall_idr: 0,
    remaining_uses: remainingUses,
    unmet_conditions: [],
  };
}

/** Formats a UTC Date as `YYYYMMDD` in `Asia/Jakarta` (WIB UTC+7) for `INV-YYYYMMDD-XXXXXX`. */
export function formatWibDateKey(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid Date passed to formatWibDateKey');
  }
  const isoWibDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: WIB_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  return isoWibDate.replace(/-/g, '');
}

/** Formats a UTC Date as `YYYY-MM-DD` in `Asia/Jakarta` (WIB UTC+7). */
export function formatWibIsoDate(date: Date = new Date()): string {
  const key = formatWibDateKey(date);
  return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
}

/** Formats an ISO timestamp or Date as `07 Dec 2026, 00:30 WIB` (or `:SS` when `includeSeconds`) in `Asia/Jakarta`. */
export function formatWibDateTime(isoUtcOrDate: string | Date, includeSeconds = false): string {
  const date = typeof isoUtcOrDate === 'string' ? new Date(isoUtcOrDate) : isoUtcOrDate;
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid timestamp passed to formatWibDateTime');
  }

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: WIB_TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(includeSeconds ? { second: '2-digit' } : {}),
    hour12: false,
  }).formatToParts(date);

  const lookup = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const timePart = includeSeconds
    ? `${lookup.hour}:${lookup.minute}:${lookup.second}`
    : `${lookup.hour}:${lookup.minute}`;
  return `${lookup.day} ${lookup.month} ${lookup.year}, ${timePart} WIB`;
}

/** Formats an ISO timestamp or Date as `HH:MM` (or `HH:MM:SS` when `includeSeconds`) in `Asia/Jakarta` (WIB UTC+7). */
export function formatWibTime(isoUtcOrDate: string | Date, includeSeconds = false): string {
  const date = typeof isoUtcOrDate === 'string' ? new Date(isoUtcOrDate) : isoUtcOrDate;
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid timestamp passed to formatWibTime');
  }

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: WIB_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    ...(includeSeconds ? { second: '2-digit' } : {}),
    hourCycle: 'h23',
  }).formatToParts(date);

  const lookup = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return includeSeconds
    ? `${lookup.hour}:${lookup.minute}:${lookup.second}`
    : `${lookup.hour}:${lookup.minute}`;
}

/** Formats a Date as `Mon, 07 Dec 2026` in `Asia/Jakarta` for the POS top bar. */
export function formatWibDateDisplay(date: Date = new Date()): string {
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid Date passed to formatWibDateDisplay');
  }
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: WIB_TIME_ZONE,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

/** Formats a `YYYY-MM-DD` WIB calendar date as `10 Dec 2026` in `Asia/Jakarta`. */
export function formatWibCalendarDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    throw new RangeError('Invalid YYYY-MM-DD date passed to formatWibCalendarDate');
  }
  const date = new Date(`${isoDate}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid calendar date passed to formatWibCalendarDate');
  }
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: WIB_TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}
