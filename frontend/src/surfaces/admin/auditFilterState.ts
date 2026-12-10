import { formatWibDateKey, type AuditDateMode } from '@starsglu/contracts';

export interface AuditFilterState {
  actor: string;
  fullName: string;
  /** Action (staff audit) or Format (sales audit) dropdown value; `ALL` by default. */
  select: string;
  dateMode: AuditDateMode;
  specificDate: string;
  dateFrom: string;
  dateTo: string;
}

export function todayWibIso(): string {
  const key = formatWibDateKey(new Date());
  return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
}

export function createDefaultAuditFilter(): AuditFilterState {
  const today = todayWibIso();
  return {
    actor: '',
    fullName: '',
    select: 'ALL',
    dateMode: 'ALL',
    specificDate: today,
    dateFrom: today,
    dateTo: today,
  };
}

/** Counts non-default facets shown on the unified Filter button badge. */
export function countActiveAuditFilters(filter: AuditFilterState): number {
  return (
    (filter.actor.trim() ? 1 : 0) +
    (filter.fullName.trim() ? 1 : 0) +
    (filter.select !== 'ALL' ? 1 : 0) +
    (filter.dateMode !== 'ALL' ? 1 : 0)
  );
}

/** Shared WIB date-mode validation used by both audit and order filter popovers. */
export function validateWibDateMode(
  dateMode: AuditDateMode,
  specificDate: string,
  dateFrom: string,
  dateTo: string,
): string | null {
  if (dateMode === 'SPECIFIC_DATE' && !specificDate) {
    return 'Choose a date (WIB).';
  }
  if (dateMode === 'DATE_RANGE') {
    if (!dateFrom || !dateTo) return 'Choose both From Date and To Date (WIB).';
    if (dateFrom > dateTo) return 'From Date must be on or before To Date.';
  }
  return null;
}

/** Returns an error message when the draft audit filter cannot be applied, else `null`. */
export function validateAuditFilter(filter: AuditFilterState): string | null {
  return validateWibDateMode(filter.dateMode, filter.specificDate, filter.dateFrom, filter.dateTo);
}

/** Serialises the filter state into the audit history query string. */
export function buildAuditQueryParams(
  filter: AuditFilterState,
  selectParam: 'action' | 'format',
  page: number,
  pageSize: number,
): URLSearchParams {
  const params = new URLSearchParams({
    date_mode: filter.dateMode,
    page: String(page),
    page_size: String(pageSize),
  });
  if (filter.dateMode === 'SPECIFIC_DATE') {
    params.set('specific_date', filter.specificDate);
  } else if (filter.dateMode === 'DATE_RANGE') {
    params.set('date_from', filter.dateFrom);
    params.set('date_to', filter.dateTo);
  }
  if (filter.actor.trim()) params.set('actor', filter.actor.trim());
  if (filter.fullName.trim()) params.set('full_name', filter.fullName.trim());
  if (filter.select !== 'ALL') params.set(selectParam, filter.select);
  return params;
}
