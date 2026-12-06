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

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer IDR value`);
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
  assertSafeInteger(cashReceived, 'cashReceived');
  assertSafeInteger(finalTotal, 'finalTotal');
  if (cashReceived < 0 || finalTotal < 0) {
    throw new RangeError('cashReceived and finalTotal must be non-negative');
  }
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
