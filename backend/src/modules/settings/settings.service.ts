import type { Pool, PoolClient } from 'pg';
import {
  DEFAULT_SERVICE_CHARGE_IDR,
  updateStoreSettingsRequestSchema,
  validateAndNormalizeQrTargetUrl,
  type StaffUserDto,
  type StoreSettingsDto,
} from '@starsglu/contracts';
import { AppError } from '../../infra/errors.js';

interface StoreSettingsRow {
  service_charge_idr: number;
  qr_base_url: string | null;
  updated_by: string | null;
  updated_at: Date | string;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function getStoreSettings(db: Pool | PoolClient): Promise<StoreSettingsDto> {
  const res = await db.query<StoreSettingsRow>(
    `SELECT service_charge_idr, qr_base_url, updated_by, updated_at
     FROM store_settings
     WHERE id = 1`,
  );
  const row = res.rows[0];
  if (!row) {
    return {
      service_charge_idr: DEFAULT_SERVICE_CHARGE_IDR,
      qr_base_url: null,
      updated_by: null,
      updated_at: new Date().toISOString(),
    };
  }
  return {
    service_charge_idr: row.service_charge_idr,
    qr_base_url: row.qr_base_url ?? null,
    updated_by: row.updated_by,
    updated_at: toIsoString(row.updated_at),
  };
}

export async function getServiceChargeIdr(db: Pool | PoolClient): Promise<number> {
  const settings = await getStoreSettings(db);
  return settings.service_charge_idr;
}

export async function getQrBaseUrl(db: Pool | PoolClient): Promise<string | null> {
  const settings = await getStoreSettings(db);
  return settings.qr_base_url ?? null;
}

export async function updateStoreSettings(
  pool: Pool,
  actor: StaffUserDto,
  rawBody: unknown,
): Promise<StoreSettingsDto> {
  const parsed = updateStoreSettingsRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid store settings payload.',
    );
  }

  const existing = await getStoreSettings(pool);
  const nextServiceCharge =
    parsed.data.service_charge_idr !== undefined
      ? parsed.data.service_charge_idr
      : existing.service_charge_idr;

  let nextQrBaseUrl = existing.qr_base_url;
  if (parsed.data.qr_base_url !== undefined) {
    if (parsed.data.qr_base_url === null || parsed.data.qr_base_url.trim() === '') {
      nextQrBaseUrl = null;
    } else {
      const checked = validateAndNormalizeQrTargetUrl(parsed.data.qr_base_url);
      if (!checked.ok) {
        throw new AppError(400, 'INVALID_QR_TARGET_URL', checked.message);
      }
      nextQrBaseUrl = checked.url;
    }
  }

  const res = await pool.query<StoreSettingsRow>(
    `INSERT INTO store_settings (id, service_charge_idr, qr_base_url, updated_by, updated_at)
     VALUES (1, $1, $2, $3, NOW())
     ON CONFLICT (id) DO UPDATE
     SET service_charge_idr = EXCLUDED.service_charge_idr,
         qr_base_url = EXCLUDED.qr_base_url,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()
     RETURNING service_charge_idr, qr_base_url, updated_by, updated_at`,
    [nextServiceCharge, nextQrBaseUrl, actor.id],
  );

  const row = res.rows[0]!;
  return {
    service_charge_idr: row.service_charge_idr,
    qr_base_url: row.qr_base_url ?? null,
    updated_by: row.updated_by,
    updated_at: toIsoString(row.updated_at),
  };
}
