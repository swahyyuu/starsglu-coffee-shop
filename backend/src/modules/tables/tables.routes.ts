import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { TABLE_CODE_REGEX, uuidSchema, type TableDto } from '@starsglu/contracts';
import { AppError } from '../../infra/errors.js';
import { requireStaffRole } from '../auth/auth.guard.js';

const createTableSchema = z.object({
  table_code: z.string().trim().min(1),
  is_active: z.boolean().default(true),
});

const updateTableSchema = z.object({
  table_code: z.string().trim().min(1).optional(),
  is_active: z.boolean().optional(),
});

function resolveUniversalMenuQrUrl(request: FastifyRequest): string {
  const configuredBase = (
    process.env.APP_PUBLIC_BASE_URL ??
    process.env.PUBLIC_BASE_URL ??
    ''
  ).trim();

  if (configuredBase) {
    return `${configuredBase.replace(/\/+$/, '')}/menu`;
  }

  const forwardedHost = request.headers['x-forwarded-host'];
  const hostHeader =
    (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) ??
    request.headers.host ??
    '127.0.0.1:5173';
  const forwardedProto = request.headers['x-forwarded-proto'];
  const protoHeader =
    (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto) ??
    request.protocol ??
    'http';
  return `${protoHeader.split(',')[0]!.trim()}://${hostHeader.split(',')[0]!.trim()}/menu`;
}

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

export async function tablesRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = requireStaffRole(['ADMIN', 'DEVELOPER']);

  app.get('/api/v1/admin/tables', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const res = await pool.query<TableDto>(
      `SELECT id, table_code, is_active
       FROM cafe_tables
       ORDER BY CASE WHEN table_code IN ('COUNTER', 'TAKE_AWAY') THEN 1 ELSE 0 END, table_code ASC`,
    );
    const universalQrUrl = resolveUniversalMenuQrUrl(request);
    return reply.code(200).send({
      tables: res.rows,
      universal_qr_url: universalQrUrl,
      universal_qr_target: universalQrUrl,
    });
  });

  app.post('/api/v1/admin/tables', { preHandler: adminOnly }, async (request, reply) => {
    const parsed = createTableSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'INVALID_TABLE_CODE',
        'Table code must be 2–10 uppercase letters, digits, or hyphens.',
      );
    }

    const code = normalizeAndValidateTableCode(parsed.data.table_code);
    const { pool } = app.starsgluInfra;

    try {
      const res = await pool.query<TableDto>(
        `INSERT INTO cafe_tables (table_code, is_active)
         VALUES ($1, $2)
         RETURNING id, table_code, is_active`,
        [code, parsed.data.is_active],
      );
      return reply.code(201).send(res.rows[0]!);
    } catch (err) {
      const pgErr = err as { code?: string };
      if (pgErr.code === '23505') {
        throw new AppError(409, 'TABLE_EXISTS', `Table ${code} already exists.`);
      }
      throw err;
    }
  });

  const handleUpdateTable = async (idRaw: string, rawBody: unknown): Promise<TableDto> => {
    const tableId = assertTableId(idRaw);
    const parsed = updateTableSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid table update payload.');
    }

    const { pool } = app.starsgluInfra;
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
  };

  app.put<{ Params: { id: string } }>(
    '/api/v1/admin/tables/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const updated = await handleUpdateTable(request.params.id, request.body);
      return reply.code(200).send(updated);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/admin/tables/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const updated = await handleUpdateTable(request.params.id, request.body);
      return reply.code(200).send(updated);
    },
  );
}
