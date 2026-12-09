import { formatIdr } from '@starsglu/contracts';

export interface PayableIdrAmountProps {
  amount: number;
  highlightLast3?: boolean;
  darkSurface?: boolean;
}

/**
 * Formats an integer IDR payable total and optionally highlights its final 3 digits
 * (e.g. `Rp 45.137`) so cashiers and guests can verify QRIS unique payment codes at a glance.
 */
export function PayableIdrAmount({
  amount,
  highlightLast3 = false,
  darkSurface = false,
}: PayableIdrAmountProps) {
  const formatted = formatIdr(amount);
  if (!highlightLast3) {
    return <>{formatted}</>;
  }

  const match = formatted.match(/^(.*?)(\d{3})$/);
  if (!match) {
    return <>{formatted}</>;
  }

  return (
    <span>
      {match[1]}
      <span
        data-testid="highlighted-unique-digits"
        className={
          darkSurface
            ? 'rounded-sm bg-vivid-cyan text-text-on-cyan px-1 font-extrabold'
            : 'rounded-sm bg-vivid-cyan-100 text-storm-green border border-status-info-border px-1 font-extrabold'
        }
      >
        {match[2]}
      </span>
    </span>
  );
}
