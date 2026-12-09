import type { Pool } from 'pg';
import { z } from 'zod';
import {
  buildPerTableQrUrl,
  TABLE_CODE_REGEX,
  uuidSchema,
  type AdminTablesResponse,
  type DeleteTableResponse,
  type TableDto,
} from '@starsglu/contracts';
import { withTransaction } from '../../infra/db.js';
import { AppError } from '../../infra/errors.js';

const SYSTEM_TABLE_CODES = new Set(['COUNTER', 'TAKE_AWAY']);

const createTableSchema = z.object({
  table_code: z.string().trim().min(1),
  label: z.string().trim().max(60).nullable().optional(),
  is_active: z.boolean().default(true),
});

const updateTableSchema = z.object({
  table_code: z.string().trim().min(1).optional(),
  label: z.string().trim().max(60).nullable().optional(),
  is_active: z.boolean().optional(),
});

function normalizeAndValidateTableCode(rawCode: string): string {
  const normalized = rawCode.trim().toUpperCase();
  if (!TABLE_CODE_REGEX.test(normalized)) {
    throw new AppError(
      400,
      'INVALID_TABLE_CODE',
      'Table code must be 2–10 uppercase letters, digits, or hyphens.',
    );
  }
  return normalized;
}

function normalizeLabel(rawLabel: string | null | undefined): string | null {
  if (typeof rawLabel !== 'string') return null;
  const trimmed = rawLabel.trim().slice(0, 60);
  return trimmed.length > 0 ? trimmed : null;
}

function assertTableId(id: string): string {
  const parsed = uuidSchema.safeParse(id);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid table ID.');
  }
  return parsed.data;
}

export function buildPerTableQrTarget(universalQrUrl: string, tableCode: string): string | undefined {
  if (SYSTEM_TABLE_CODES.has(tableCode)) {
    return undefined;
  }
  return buildPerTableQrUrl(universalQrUrl, tableCode);
}

export async function listAdminTables(
  pool: Pool,
  universalQrUrl: string,
  qrBaseUrl: string | null = null,
): Promise<AdminTablesResponse> {
  const res = await pool.query<TableDto>(
    `SELECT id, table_code, label, is_active
     FROM cafe_tables
     WHERE table_code NOT IN ('COUNTER', 'TAKE_AWAY')
     ORDER BY table_code ASC`,
  );

  return {
    tables: res.rows.map((row) => {
      const qrTarget = buildPerTableQrTarget(universalQrUrl, row.table_code);
      return qrTarget ? { ...row, qr_target: qrTarget } : row;
    }),
    universal_qr_url: universalQrUrl,
    universal_qr_target: universalQrUrl,
    qr_base_url: qrBaseUrl,
  };
}

export async function createAdminTable(
  pool: Pool,
  rawBody: unknown,
  universalQrUrl: string,
): Promise<TableDto> {
  const parsed = createTableSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(
      400,
      'INVALID_TABLE_CODE',
      'Table code must be 2–10 uppercase letters, digits, or hyphens.',
    );
  }

  const code = normalizeAndValidateTableCode(parsed.data.table_code);
  const label = normalizeLabel(parsed.data.label);

  try {
    const res = await pool.query<TableDto>(
      `INSERT INTO cafe_tables (table_code, label, is_active)
       VALUES ($1, $2, $3)
       RETURNING id, table_code, label, is_active`,
      [code, label, parsed.data.is_active],
    );
    const created = res.rows[0]!;
    const qrTarget = buildPerTableQrTarget(universalQrUrl, created.table_code);
    return qrTarget ? { ...created, qr_target: qrTarget } : created;
  } catch (err) {
    const pgErr = err as { code?: string };
    if (pgErr.code === '23505') {
      throw new AppError(409, 'TABLE_EXISTS', `Table ${code} already exists.`);
    }
    throw err;
  }
}

export async function updateAdminTable(
  pool: Pool,
  idRaw: string,
  rawBody: unknown,
  universalQrUrl?: string,
): Promise<TableDto> {
  const tableId = assertTableId(idRaw);
  const parsed = updateTableSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid table update payload.');
  }

  const existingRes = await pool.query<TableDto>(
    `SELECT id, table_code, label, is_active FROM cafe_tables WHERE id = $1`,
    [tableId],
  );
  const existing = existingRes.rows[0];
  if (!existing) {
    throw new AppError(404, 'TABLE_NOT_FOUND', 'Table not found.');
  }

  const nextCode =
    parsed.data.table_code !== undefined
      ? normalizeAndValidateTableCode(parsed.data.table_code)
      : existing.table_code;

  if (SYSTEM_TABLE_CODES.has(existing.table_code) && nextCode !== existing.table_code) {
    throw new AppError(
      409,
      'CANNOT_MODIFY_SYSTEM_TABLE',
      `System table ${existing.table_code} cannot be renamed.`,
    );
  }

  const nextLabel =
    parsed.data.label !== undefined ? normalizeLabel(parsed.data.label) : (existing.label ?? null);

  const nextActive =
    parsed.data.is_active !== undefined ? parsed.data.is_active : existing.is_active;

  try {
    const updated = await pool.query<TableDto>(
      `UPDATE cafe_tables
       SET table_code = $2, label = $3, is_active = $4
       WHERE id = $1
       RETURNING id, table_code, label, is_active`,
      [tableId, nextCode, nextLabel, nextActive],
    );
    const row = updated.rows[0]!;
    if (universalQrUrl) {
      const qrTarget = buildPerTableQrTarget(universalQrUrl, row.table_code);
      return qrTarget ? { ...row, qr_target: qrTarget } : row;
    }
    return row;
  } catch (err) {
    const pgErr = err as { code?: string };
    if (pgErr.code === '23505') {
      throw new AppError(409, 'TABLE_EXISTS', `Table ${nextCode} already exists.`);
    }
    throw err;
  }
}

export async function deleteAdminTable(pool: Pool, idRaw: string): Promise<DeleteTableResponse> {
  const tableId = assertTableId(idRaw);

  return withTransaction(pool, async (client) => {
    const existingRes = await client.query<TableDto>(
      `SELECT id, table_code, is_active
       FROM cafe_tables
       WHERE id = $1
       FOR UPDATE`,
      [tableId],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new AppError(404, 'TABLE_NOT_FOUND', 'Table not found.');
    }

    if (SYSTEM_TABLE_CODES.has(existing.table_code)) {
      throw new AppError(
        409,
        'CANNOT_DELETE_SYSTEM_TABLE',
        `System destination ${existing.table_code} cannot be deleted.`,
      );
    }

    await client.query(`DELETE FROM cafe_tables WHERE id = $1`, [tableId]);
    return {
      deleted: true,
      id: existing.id,
      table_code: existing.table_code,
    };
  });
}
