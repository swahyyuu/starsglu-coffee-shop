import { formatIdr } from './pricing.js';
import type { ProductAuditLogDto } from './schemas.js';

// === Batch 2.5K: Staff / Sales audit multi-facet filters (Items #3 & #4) ===

export const STAFF_AUDIT_ACTION_FILTERS = [
  'ALL',
  'STAFF_CREATED',
  'STAFF_UPDATED',
  'ROLE_CHANGED',
  'PASSWORD_RESET',
  'TOTP_ENROLLED',
  'TOTP_RESET',
  'ACTIVATED',
  'DEACTIVATED',
  'STAFF_DELETED',
] as const;
export type StaffAuditActionFilter = (typeof STAFF_AUDIT_ACTION_FILTERS)[number];

export const STAFF_AUDIT_ACTION_FILTER_LABELS: Record<StaffAuditActionFilter, string> = {
  ALL: 'All Actions',
  STAFF_CREATED: 'Staff Created',
  STAFF_UPDATED: 'Staff Updated',
  ROLE_CHANGED: 'Role Changed',
  PASSWORD_RESET: 'Password Reset',
  TOTP_ENROLLED: '2FA Enrolled',
  TOTP_RESET: '2FA Reset',
  ACTIVATED: 'Activated',
  DEACTIVATED: 'Deactivated',
  STAFF_DELETED: 'Staff Deleted',
};

export const SALES_EXPORT_FORMAT_FILTERS = ['ALL', 'PDF', 'XLSX'] as const;
export type SalesExportFormatFilter = (typeof SALES_EXPORT_FORMAT_FILTERS)[number];

export const SALES_EXPORT_FORMAT_FILTER_LABELS: Record<SalesExportFormatFilter, string> = {
  ALL: 'All Formats',
  PDF: 'PDF (.pdf)',
  XLSX: 'Excel (.xlsx)',
};

/** Raw `staff_audit_logs.action` value(s) behind each dropdown option (status split via summary). */
export const STAFF_AUDIT_FILTER_RAW_ACTION: Record<
  Exclude<StaffAuditActionFilter, 'ALL'>,
  { action: string; summaryEndsWith?: string }
> = {
  STAFF_CREATED: { action: 'STAFF_CREATED_PENDING_OTP' },
  STAFF_UPDATED: { action: 'STAFF_PROFILE_UPDATED' },
  ROLE_CHANGED: { action: 'STAFF_ROLE_CHANGED' },
  PASSWORD_RESET: { action: 'STAFF_PASSWORD_RESET' },
  TOTP_ENROLLED: { action: 'TOTP_ENROLLED' },
  TOTP_RESET: { action: 'TOTP_RESET_BY_ADMIN' },
  ACTIVATED: { action: 'STAFF_STATUS_CHANGED', summaryEndsWith: ' to ACTIVE.' },
  DEACTIVATED: { action: 'STAFF_STATUS_CHANGED', summaryEndsWith: ' to DEACTIVATED.' },
  STAFF_DELETED: { action: 'STAFF_DELETED' },
};

export function matchesStaffAuditAction(
  filter: StaffAuditActionFilter,
  entry: { action: string; summary: string },
): boolean {
  if (filter === 'ALL') return true;
  const raw = STAFF_AUDIT_FILTER_RAW_ACTION[filter];
  if (entry.action !== raw.action) return false;
  return raw.summaryEndsWith ? entry.summary.endsWith(raw.summaryEndsWith) : true;
}

/** Case-insensitive substring match used by MSW mirrors of the backend ILIKE filters. */
export function textIncludes(haystack: string | null | undefined, needle: string): boolean {
  const n = needle.trim().toLowerCase();
  if (!n) return true;
  return (haystack ?? '').toLowerCase().includes(n);
}

// === Batch 2.5K: Human-readable Product Audit History (Item #1) ===

export interface HumanProductAudit {
  /** Short action headline, e.g. `Stock Status Changed -> Out of Stock`. */
  actionLabel: string;
  /** One readable sentence describing what happened. */
  summary: string;
  /** Field-level diffs, e.g. `Price: Rp 32.000 -> Rp 35.000`. */
  details: string[];
}

type Snapshot = Record<string, unknown> | null | undefined;

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function availabilityLabel(value: unknown): string {
  return value === true ? 'Available' : 'Out of Stock';
}

function stableJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

function productName(before: Snapshot, after: Snapshot): string {
  return str(after?.name) ?? str(before?.name) ?? 'product';
}

export function formatProductAuditHuman(
  log: Pick<ProductAuditLogDto, 'action' | 'before_snapshot_json' | 'after_snapshot_json'>,
): HumanProductAudit {
  const before = log.before_snapshot_json;
  const after = log.after_snapshot_json;
  const name = productName(before, after);

  if (log.action === 'PRODUCT_CREATED') {
    const details: string[] = [];
    if (typeof after?.price_idr === 'number') details.push(`Price: ${formatIdr(after.price_idr)}`);
    const category = str(after?.category_name);
    if (category) details.push(`Category: ${category}`);
    if (typeof after?.is_available === 'boolean') {
      details.push(`Availability: ${availabilityLabel(after.is_available)}`);
    }
    const groups = Array.isArray(after?.option_groups) ? after.option_groups.length : 0;
    if (groups > 0) details.push(`Option Groups: ${groups}`);
    return { actionLabel: 'Product Created', summary: `Created product "${name}".`, details };
  }

  if (log.action === 'PRODUCT_ARCHIVED') {
    return {
      actionLabel: 'Archived',
      summary: `Archived product "${name}"; hidden from menu and POS.`,
      details: [],
    };
  }

  if (log.action === 'PRODUCT_IMAGE_UPDATED') {
    return {
      actionLabel: 'Product Updated',
      summary: `Updated product image for "${name}".`,
      details: ['Image updated'],
    };
  }

  const details: string[] = [];
  const changed = { availability: false, other: false };

  if (before && after) {
    if (str(before.name) !== str(after.name) && str(after.name)) {
      details.push(`Name: ${str(before.name) ?? '—'} -> ${str(after.name)}`);
      changed.other = true;
    }
    if (typeof before.price_idr === 'number' && typeof after.price_idr === 'number') {
      if (before.price_idr !== after.price_idr) {
        details.push(`Price: ${formatIdr(before.price_idr)} -> ${formatIdr(after.price_idr)}`);
        changed.other = true;
      }
    }
    const beforeCategory = str(before.category_name);
    const afterCategory = str(after.category_name);
    if (afterCategory && beforeCategory !== afterCategory) {
      details.push(`Category: ${beforeCategory ?? '—'} -> ${afterCategory}`);
      changed.other = true;
    }
    if ((before.description ?? '') !== (after.description ?? '') && 'description' in after) {
      details.push('Description updated');
      changed.other = true;
    }
    if (before.is_available !== after.is_available && typeof after.is_available === 'boolean') {
      details.push(
        `Availability: ${availabilityLabel(before.is_available)} -> ${availabilityLabel(after.is_available)}`,
      );
      changed.availability = true;
    }
    if (
      'option_groups' in after &&
      stableJson(before.option_groups) !== stableJson(after.option_groups)
    ) {
      details.push('Option Groups updated');
      changed.other = true;
    }
    if (
      ('image_key' in after && before.image_key !== after.image_key) ||
      ('image_url' in after && before.image_url !== after.image_url)
    ) {
      details.push('Image updated');
      changed.other = true;
    }
  }

  if (changed.availability && !changed.other) {
    const next = availabilityLabel(after?.is_available);
    return {
      actionLabel: `Stock Status Changed -> ${next}`,
      summary: `Marked "${name}" as ${next}.`,
      details,
    };
  }

  return {
    actionLabel: 'Product Updated',
    summary: `Updated product "${name}".`,
    details: details.length > 0 ? details : ['No field-level changes recorded.'],
  };
}
