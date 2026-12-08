import type { Pool, PoolClient } from 'pg';
import {
  DEFAULT_SERVICE_CHARGE_IDR,
  updateStoreSettingsRequestSchema,
  type StaffUserDto,
  type StoreSettingsDto,
} from '@starsglu/contracts';

interface StoreSettingsRow {
  service_charge_idr: number;
  updated_by: string | null;
  updated_at: Date | string;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function getStoreSettings(db: Pool | PoolClient): Promise<StoreSettingsDto> {
  const res = await db.query<StoreSettingsRow>(
    `SELECT service_charge_idr, updated_by, updated_at
     FROM store_settings
     WHERE id = 1`,
  );
  const row = res.rows[0];
  if (!row) {
    return {
      service_charge_idr: DEFAULT_SERVICE_CHARGE_IDR,
      updated_by: null,
      updated_at: new Date().toISOString(),
    };
  }
  return {
    service_charge_idr: row.service_charge_idr,
    updated_by: row.updated_by,
    updated_at: toIsoString(row.updated_at),
  };
}

export async function getServiceChargeIdr(db: Pool | PoolClient): Promise<number> {
  const settings = await getStoreSettings(db);
  return settings.service_charge_idr;
}

export async function updateStoreSettings(
  pool: Pool,
  actor: StaffUserDto,
  rawBody: unknown,
): Promise<StoreSettingsDto> {
  const payload = updateStoreSettingsRequestSchema.parse(rawBody);

  const res = await pool.query<StoreSettingsRow>(
    `INSERT INTO store_settings (id, service_charge_idr, updated_by, updated_at)
     VALUES (1, $1, $2, NOW())
     ON CONFLICT (id) DO UPDATE
     SET service_charge_idr = EXCLUDED.service_charge_idr,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()
     RETURNING service_charge_idr, updated_by, updated_at`,
    [payload.service_charge_idr, actor.id],
  );

  const row = res.rows[0]!;
  return {
    service_charge_idr: row.service_charge_idr,
    updated_by: row.updated_by,
    updated_at: toIsoString(row.updated_at),
  };
}
