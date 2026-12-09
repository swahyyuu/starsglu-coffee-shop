import type { Pool } from 'pg';
import { z } from 'zod';
import {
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
  is_active: z.boolean().default(true),
});

const updateTableSchema = z.object({
  table_code: z.string().trim().min(1).optional(),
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
  return `${universalQrUrl}?table=${encodeURIComponent(tableCode)}`;
}

export async function listAdminTables(
  pool: Pool,
  universalQrUrl: string,
): Promise<AdminTablesResponse> {
  const res = await pool.query<TableDto>(
    `SELECT id, table_code, is_active
     FROM cafe_tables
     ORDER BY CASE WHEN table_code IN ('COUNTER', 'TAKE_AWAY') THEN 1 ELSE 0 END, table_code ASC`,
  );

  return {
    tables: res.rows.map((row) => {
      const qrTarget = buildPerTableQrTarget(universalQrUrl, row.table_code);
      return qrTarget ? { ...row, qr_target: qrTarget } : row;
    }),
    universal_qr_url: universalQrUrl,
    universal_qr_target: universalQrUrl,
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

  try {
    const res = await pool.query<TableDto>(
      `INSERT INTO cafe_tables (table_code, is_active)
       VALUES ($1, $2)
       RETURNING id, table_code, is_active`,
      [code, parsed.data.is_active],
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
): Promise<TableDto> {
  const tableId = assertTableId(idRaw);
  const parsed = updateTableSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid table update payload.');
  }

  const existingRes = await pool.query<TableDto>(
    `SELECT id, table_code, is_active FROM cafe_tables WHERE id = $1`,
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

  const nextActive =
    parsed.data.is_active !== undefined ? parsed.data.is_active : existing.is_active;

  try {
    const updated = await pool.query<TableDto>(
      `UPDATE cafe_tables
       SET table_code = $2, is_active = $3
       WHERE id = $1
       RETURNING id, table_code, is_active`,
      [tableId, nextCode, nextActive],
    );
    return updated.rows[0]!;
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

    const orderCountRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM orders WHERE table_code = $1`,
      [existing.table_code],
    );
    const orderCount = orderCountRes.rows[0]?.cnt ?? 0;
    if (orderCount > 0) {
      throw new AppError(
        409,
        'TABLE_HAS_ORDERS',
        `Table ${existing.table_code} is referenced by ${orderCount} historical order(s) and cannot be deleted. Deactivate it instead to preserve order integrity.`,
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
