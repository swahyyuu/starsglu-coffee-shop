import type { OrderStatus, PaymentStatus, StaffStatus } from '@starsglu/contracts';

export type PillDomainStatus =
  | OrderStatus
  | PaymentStatus
  | StaffStatus
  | 'In Stock'
  | 'Sold Out'
  | 'Out of Stock'
  | 'Available'
  | 'Need to re-stock'
  | 'IN_STOCK'
  | 'SOLD_OUT'
  | 'AVAILABLE'
  | 'NEED_RESTOCK'
  | '2FA_ACTIVE'
  | '2FA_PENDING';

export interface StatusPillProps {
  status: PillDomainStatus;
  label?: string;
  className?: string;
}

interface StatusStyle {
  classes: string;
  dotClass: string;
  defaultLabel: string;
}

const STATUS_STYLE_MAP: Record<PillDomainStatus, StatusStyle> = {
  WAITING_PAYMENT: {
    classes: 'bg-status-warning-bg text-status-warning-text border-status-warning-border',
    dotClass: 'bg-status-warning-text',
    defaultLabel: 'Waiting Payment',
  },
  UNPAID: {
    classes: 'bg-status-warning-bg text-status-warning-text border-status-warning-border',
    dotClass: 'bg-status-warning-text',
    defaultLabel: 'Unpaid',
  },
  PENDING_EMAIL_VERIFICATION: {
    classes: 'bg-status-warning-bg text-status-warning-text border-status-warning-border',
    dotClass: 'bg-status-warning-text',
    defaultLabel: 'Pending OTP',
  },
  PAID: {
    classes: 'bg-status-success-bg text-status-success-text border-status-success-border',
    dotClass: 'bg-status-success-text',
    defaultLabel: 'Paid',
  },
  COMPLETED: {
    classes: 'bg-status-success-bg text-status-success-text border-status-success-border',
    dotClass: 'bg-status-success-text',
    defaultLabel: 'Completed',
  },
  ACTIVE: {
    classes: 'bg-status-success-bg text-status-success-text border-status-success-border',
    dotClass: 'bg-status-success-text',
    defaultLabel: 'Active',
  },
  'In Stock': {
    classes: 'bg-status-success-bg text-status-success-text border-status-success-border',
    dotClass: 'bg-status-success-text',
    defaultLabel: 'In Stock',
  },
  IN_STOCK: {
    classes: 'bg-status-success-bg text-status-success-text border-status-success-border',
    dotClass: 'bg-status-success-text',
    defaultLabel: 'In Stock',
  },
  Available: {
    classes: 'bg-status-success-bg text-status-success-text border-status-success-border',
    dotClass: 'bg-status-success-text',
    defaultLabel: 'Available',
  },
  AVAILABLE: {
    classes: 'bg-status-success-bg text-status-success-text border-status-success-border',
    dotClass: 'bg-status-success-text',
    defaultLabel: 'Available',
  },
  IN_PROGRESS: {
    classes: 'bg-status-info-bg text-status-info-text border-status-info-border',
    dotClass: 'bg-status-info-text',
    defaultLabel: 'In Progress',
  },
  READY: {
    classes: 'bg-vivid-cyan text-text-on-cyan border-storm-green',
    dotClass: 'bg-storm-green',
    defaultLabel: 'Ready',
  },
  CANCELLED: {
    classes: 'bg-status-danger-bg text-status-danger-text border-status-danger-border',
    dotClass: 'bg-status-danger-text',
    defaultLabel: 'Cancelled',
  },
  DEACTIVATED: {
    classes: 'bg-status-danger-bg text-status-danger-text border-status-danger-border',
    dotClass: 'bg-status-danger-text',
    defaultLabel: 'Deactivated',
  },
  'Sold Out': {
    classes: 'bg-status-danger-bg text-status-danger-text border-status-danger-border',
    dotClass: 'bg-status-danger-text',
    defaultLabel: 'Sold Out',
  },
  'Out of Stock': {
    classes: 'bg-status-danger-bg text-status-danger-text border-status-danger-border',
    dotClass: 'bg-status-danger-text',
    defaultLabel: 'Out of Stock',
  },
  SOLD_OUT: {
    classes: 'bg-status-danger-bg text-status-danger-text border-status-danger-border',
    dotClass: 'bg-status-danger-text',
    defaultLabel: 'Sold Out',
  },
  'Need to re-stock': {
    classes: 'bg-status-danger-bg text-status-danger-text border-status-danger-border',
    dotClass: 'bg-status-danger-text',
    defaultLabel: 'Need to re-stock',
  },
  NEED_RESTOCK: {
    classes: 'bg-status-danger-bg text-status-danger-text border-status-danger-border',
    dotClass: 'bg-status-danger-text',
    defaultLabel: 'Need to re-stock',
  },
  '2FA_ACTIVE': {
    classes: 'bg-status-success-bg text-status-success-text border-status-success-border',
    dotClass: 'bg-status-success-text',
    defaultLabel: '2FA Active',
  },
  '2FA_PENDING': {
    classes: 'bg-status-warning-bg text-status-warning-text border-status-warning-border',
    dotClass: 'bg-status-warning-text',
    defaultLabel: '2FA Pending Setup',
  },
};

export function StatusPill({ status, label, className = '' }: StatusPillProps) {
  const style = STATUS_STYLE_MAP[status];

  return (
    <span
      className={[
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-[1.35] whitespace-nowrap tabular-nums',
        style.classes,
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${style.dotClass}`} aria-hidden="true" />
      <span>{label ?? style.defaultLabel}</span>
    </span>
  );
}
