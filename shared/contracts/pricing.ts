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

export interface OrderTotalsBreakdown {
  subtotal_idr: number;
  discount_idr: number;
  taxable_idr: number;
  tax_idr: number;
  pre_rounding_total_idr: number;
  rounding_adjustment_idr: number;
  final_total_idr: number;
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
 * Computes complete integer IDR order totals:
 * post-discount 11% tax (`Math.round(taxable * 0.11)`) + Cash-only Dibuletin round-up.
 */
export function calculateOrderTotals(
  subtotalIdr: number,
  discountIdr: number,
  paymentMethod: PricingPaymentMethod,
  applyCashRounding: boolean,
): OrderTotalsBreakdown {
  assertNonNegativeSafeInteger(subtotalIdr, 'subtotalIdr');
  assertNonNegativeSafeInteger(discountIdr, 'discountIdr');

  const clampedDiscount = Math.min(subtotalIdr, discountIdr);
  const taxable_idr = subtotalIdr - clampedDiscount;
  const tax_idr = Math.round((taxable_idr * TAX_RATE_PERCENT) / 100);
  const pre_rounding_total_idr = taxable_idr + tax_idr;
  const rounding_adjustment_idr = calculateDibuletinAdjustmentIdr(
    pre_rounding_total_idr,
    paymentMethod,
    applyCashRounding,
  );
  const final_total_idr = pre_rounding_total_idr + rounding_adjustment_idr;

  return {
    subtotal_idr: subtotalIdr,
    discount_idr: clampedDiscount,
    taxable_idr,
    tax_idr,
    pre_rounding_total_idr,
    rounding_adjustment_idr,
    final_total_idr,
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

/** Formats an ISO timestamp or Date as `07 Dec 2026, 00:30 WIB` in `Asia/Jakarta`. */
export function formatWibDateTime(isoUtcOrDate: string | Date): string {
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
    hour12: false,
  }).formatToParts(date);

  const lookup = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${lookup.day} ${lookup.month} ${lookup.year}, ${lookup.hour}:${lookup.minute} WIB`;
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
