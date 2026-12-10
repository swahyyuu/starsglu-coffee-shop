import type { AuditDateMode } from '@starsglu/contracts';
import { todayWibIso, validateWibDateMode } from './auditFilterState';

export type OrderStatusFilter = '' | 'COMPLETED' | 'CANCELLED';
export type OrderPaymentMethodFilter = '' | 'QR' | 'CASH';

export interface OrdersFilterState {
  status: OrderStatusFilter;
  paymentMethod: OrderPaymentMethodFilter;
  dateMode: AuditDateMode;
  specificDate: string;
  dateFrom: string;
  dateTo: string;
}

export function createDefaultOrdersFilter(): OrdersFilterState {
  const today = todayWibIso();
  return {
    status: '',
    paymentMethod: '',
    dateMode: 'ALL',
    specificDate: today,
    dateFrom: today,
    dateTo: today,
  };
}

/** Number of non-default facets, shown as the badge on the unified Filter button. */
export function countActiveOrdersFilters(filter: OrdersFilterState): number {
  return (
    (filter.status ? 1 : 0) +
    (filter.paymentMethod ? 1 : 0) +
    (filter.dateMode !== 'ALL' ? 1 : 0)
  );
}

/** Returns an error message when the draft cannot be applied, else `null`. */
export function validateOrdersFilter(filter: OrdersFilterState): string | null {
  return validateWibDateMode(filter.dateMode, filter.specificDate, filter.dateFrom, filter.dateTo);
}

/** Maps the filter onto `/api/v1/admin/orders` query params (WIB `YYYY-MM-DD`). */
export function applyOrdersFilterParams(params: URLSearchParams, filter: OrdersFilterState): void {
  if (filter.status) params.set('order_status', filter.status);
  if (filter.paymentMethod) params.set('payment_method', filter.paymentMethod);
  if (filter.dateMode === 'SPECIFIC_DATE') {
    params.set('date_from', filter.specificDate);
    params.set('date_to', filter.specificDate);
  } else if (filter.dateMode === 'DATE_RANGE') {
    params.set('date_from', filter.dateFrom);
    params.set('date_to', filter.dateTo);
  }
}
