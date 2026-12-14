import { z } from 'zod';
import {
  auditDateModeSchema,
  STAFF_AUDIT_ACTION_FILTERS,
  SALES_EXPORT_FORMAT_FILTERS,
  type AuditDateMode,
  type SalesExportFormatFilter,
  type StaffAuditActionFilter,
} from '@starsglu/contracts';
import { AppError } from './errors.js';

const WIB_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function isValidWibCalendarDate(dateStr: string): boolean {
  if (!WIB_DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m! - 1 &&
    dt.getUTCDate() === d
  );
}

export function addDaysWibIso(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return dt.toISOString().slice(0, 10);
}

const auditHistoryQuerySchema = z.object({
  date_mode: auditDateModeSchema.default('ALL'),
  actor: z.string().trim().max(60).optional(),
  full_name: z.string().trim().max(120).optional(),
  action: z.enum(STAFF_AUDIT_ACTION_FILTERS).default('ALL'),
  format: z.enum(SALES_EXPORT_FORMAT_FILTERS).default('ALL'),
  specific_date: z.string().trim().optional(),
  date_from: z.string().trim().optional(),
  date_to: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(10),
});

export interface ParsedAuditHistoryQuery {
  actor: string | null;
  fullName: string | null;
  action: StaffAuditActionFilter;
  format: SalesExportFormatFilter;
  dateMode: AuditDateMode;
  startWib: string | null;
  endExclusiveWib: string | null;
  page: number;
  pageSize: number;
  offset: number;
}

export function parseAuditHistoryQuery(rawQuery: unknown): ParsedAuditHistoryQuery {
  const rawObj = (rawQuery ?? {}) as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawObj)) {
    if (v !== '' && v !== undefined && v !== null) {
      cleaned[k] = v;
    }
  }

  const parsed = auditHistoryQuerySchema.safeParse(cleaned);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid audit history filter or pagination parameters.', {
      issues: parsed.error.issues,
    });
  }

  const { date_mode, specific_date, date_from, date_to, page, page_size, actor, full_name, action, format } =
    parsed.data;

  if (specific_date !== undefined && !isValidWibCalendarDate(specific_date)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'specific_date must be a valid YYYY-MM-DD WIB date.');
  }
  if (date_from !== undefined && !isValidWibCalendarDate(date_from)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'date_from must be a valid YYYY-MM-DD WIB date.');
  }
  if (date_to !== undefined && !isValidWibCalendarDate(date_to)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'date_to must be a valid YYYY-MM-DD WIB date.');
  }
  if (date_from && date_to && date_from > date_to) {
    throw new AppError(400, 'VALIDATION_ERROR', 'date_from must be on or before date_to.');
  }

  let effectiveMode: AuditDateMode = date_mode;
  if (date_mode === 'ALL') {
    if (specific_date) effectiveMode = 'SPECIFIC_DATE';
    else if (date_from || date_to) effectiveMode = 'DATE_RANGE';
  }

  let startWib: string | null = null;
  let endExclusiveWib: string | null = null;

  if (effectiveMode === 'SPECIFIC_DATE') {
    if (!specific_date) {
      throw new AppError(400, 'VALIDATION_ERROR', 'specific_date is required for SPECIFIC_DATE mode.');
    }
    startWib = specific_date;
    endExclusiveWib = addDaysWibIso(specific_date, 1);
  } else if (effectiveMode === 'DATE_RANGE') {
    if (!date_from && !date_to) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'date_from or date_to is required for DATE_RANGE mode.',
      );
    }
    const resolvedFrom = date_from ?? date_to!;
    const resolvedTo = date_to ?? date_from!;
    startWib = resolvedFrom;
    endExclusiveWib = addDaysWibIso(resolvedTo, 1);
  }

  return {
    actor: actor || null,
    fullName: full_name || null,
    action,
    format,
    dateMode: effectiveMode,
    startWib,
    endExclusiveWib,
    page,
    pageSize: page_size,
    offset: (page - 1) * page_size,
  };
}

/** Escapes `%`, `_` and `\` so user text is matched literally inside ILIKE. */
export function likeContains(text: string): string {
  return `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

export interface AuditWhereColumns {
  timestamp: string;
  actorUsername?: string;
  actorFullName?: string;
}

/**
 * Builds a parameterised WHERE clause from the WIB date range plus optional
 * Actor / Full Name ILIKE facets. `extraConditions` receive raw SQL fragments
 * that must not embed user input.
 */
export function buildAuditWhere(
  columns: AuditWhereColumns,
  filter: Pick<ParsedAuditHistoryQuery, 'startWib' | 'endExclusiveWib' | 'actor' | 'fullName'>,
  values: unknown[],
  extraConditions: string[] = [],
): string {
  const conditions: string[] = [];
  if (filter.startWib && filter.endExclusiveWib) {
    const startParam = `$${values.length + 1}`;
    const endParam = `$${values.length + 2}`;
    values.push(filter.startWib, filter.endExclusiveWib);
    conditions.push(
      `${columns.timestamp} >= ((${startParam}::date)::timestamp AT TIME ZONE 'Asia/Jakarta')`,
      `${columns.timestamp} < ((${endParam}::date)::timestamp AT TIME ZONE 'Asia/Jakarta')`,
    );
  }
  if (filter.actor && columns.actorUsername) {
    values.push(likeContains(filter.actor));
    conditions.push(`${columns.actorUsername} ILIKE $${values.length} ESCAPE '\\'`);
  }
  if (filter.fullName && columns.actorFullName) {
    values.push(likeContains(filter.fullName));
    conditions.push(`${columns.actorFullName} ILIKE $${values.length} ESCAPE '\\'`);
  }
  conditions.push(...extraConditions);
  return conditions.length > 0 ? `WHERE ${conditions.join('\n            AND ')}` : '';
}