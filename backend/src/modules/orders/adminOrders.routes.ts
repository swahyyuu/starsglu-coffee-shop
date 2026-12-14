import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  TABLE_CODE_REGEX,
  uuidSchema,
  type OrderAuditLogDto,
  type OrderStatus,
  type PaymentMethod,
} from '@starsglu/contracts';
import { likeContains } from '../../infra/auditFilters.js';
import { AppError } from '../../infra/errors.js';
import { requireStaffRole } from '../auth/auth.guard.js';
import { cancelUnpaidOrder } from './cashierOrders.service.js';
import { loadOrdersByIds } from './orders.service.js';

const WIB_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(dateStr: string): boolean {
  if (!WIB_DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m! - 1 &&
    dt.getUTCDate() === d
  );
}

const endpointOrderStatusEnum = z.enum(['COMPLETED', 'CANCELLED']) satisfies z.ZodType<
  Extract<OrderStatus, 'COMPLETED' | 'CANCELLED'>
>;

const paymentMethodEnum = z.enum(['QR', 'CASH']) satisfies z.ZodType<PaymentMethod>;

const adminOrdersQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  search: z.string().trim().max(100).optional(),
  order_status: endpointOrderStatusEnum.optional(),
  status: endpointOrderStatusEnum.optional(),
  payment_method: paymentMethodEnum.optional(),
  table_code: z.string().trim().optional(),
  date_from: z.string().trim().optional(),
  date_to: z.string().trim().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  offset: z.coerce.number().int().min(0).default(0),
});

function validateOptionalTableCode(raw?: string): string | undefined {
  if (!raw) return undefined;
  const upper = raw.toUpperCase();
  if (!TABLE_CODE_REGEX.test(upper)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid table_code filter.');
  }
  return upper;
}

function validateOptionalWibDate(raw: string | undefined, fieldName: string): string | undefined {
  if (!raw) return undefined;
  if (!isValidCalendarDate(raw)) {
    throw new AppError(400, 'VALIDATION_ERROR', `${fieldName} must be a valid YYYY-MM-DD WIB date.`);
  }
  return raw;
}

interface OrderAuditRow {
  id: string;
  order_id: string;
  actor_type: OrderAuditLogDto['actor_type'];
  actor_user_id: string | null;
  actor_username: string | null;
  actor_full_name: string;
  actor_role: string | null;
  action: string;
  before_snapshot_json: Record<string, unknown> | null;
  after_snapshot_json: Record<string, unknown> | null;
  metadata_json: Record<string, unknown> | null;
  created_at: Date | string;
}

export async function adminOrdersRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = requireStaffRole(['ADMIN', 'DEVELOPER']);

  app.get('/api/v1/admin/orders', { preHandler: adminOnly }, async (request, reply) => {
    const rawQuery = (request.query ?? {}) as Record<string, unknown>;
    const normalizedQuery: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawQuery)) {
      if (v !== '' && v !== undefined) {
        normalizedQuery[k] = v;
      }
    }

    const query = adminOrdersQuerySchema.parse(normalizedQuery);
    const tableCodeFilter = validateOptionalTableCode(query.table_code);
    const dateFromFilter = validateOptionalWibDate(query.date_from, 'date_from');
    const dateToFilter = validateOptionalWibDate(query.date_to, 'date_to');
    const { pool } = app.starsgluInfra;

    const conditions: string[] = [];
    const values: unknown[] = [];
    let paramIndex = 1;

    const orderStatus = query.order_status ?? query.status;
    if (orderStatus) {
      conditions.push(`o.order_status = $${paramIndex++}`);
      values.push(orderStatus);
    } else {
      conditions.push(`o.order_status IN ('COMPLETED', 'CANCELLED')`);
    }

    if (query.payment_method) {
      conditions.push(`o.payment_method = $${paramIndex++}`);
      values.push(query.payment_method);
    }

    if (tableCodeFilter) {
      conditions.push(`o.table_code = $${paramIndex++}`);
      values.push(tableCodeFilter);
    }

    if (dateFromFilter) {
      conditions.push(
        `o.created_at >= (($${paramIndex++}::date)::timestamp AT TIME ZONE 'Asia/Jakarta')`,
      );
      values.push(dateFromFilter);
    }

    if (dateToFilter) {
      conditions.push(
        `o.created_at < ((($${paramIndex++}::date + 1)::timestamp) AT TIME ZONE 'Asia/Jakarta')`,
      );
      values.push(dateToFilter);
    }

    const searchTerm = (query.q ?? query.search ?? '').trim();
    if (searchTerm) {
      const pattern = likeContains(searchTerm);
      conditions.push(
        `(o.customer_name ILIKE $${paramIndex} ESCAPE '\\' OR o.slip_code ILIKE $${paramIndex} ESCAPE '\\' OR COALESCE(o.receipt_lookup_code, '') ILIKE $${paramIndex} ESCAPE '\\' OR COALESCE(i.invoice_number, '') ILIKE $${paramIndex} ESCAPE '\\')`,
      );
      values.push(pattern);
      paramIndex += 1;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limitParam = `$${paramIndex++}`;
    const offsetParam = `$${paramIndex++}`;
    values.push(query.limit, query.offset);

    const idsRes = await pool.query<{ id: string }>(
      `SELECT o.id
       FROM orders o
       LEFT JOIN invoices i ON i.order_id = o.id
       ${whereClause}
       ORDER BY o.created_at DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      values,
    );

    const orders = await loadOrdersByIds(
      pool,
      idsRes.rows.map((row) => row.id),
    );
    return reply.code(200).send(orders);
  });

  app.get<{ Params: { id: string } }>(
    '/api/v1/admin/orders/:id/audit',
    { preHandler: adminOnly },
    async (request, reply) => {
      const parsedId = uuidSchema.safeParse(request.params.id);
      if (!parsedId.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid order ID.');
      }

      const { pool } = app.starsgluInfra;
      const orderCheck = await pool.query<{ id: string }>(
        `SELECT id FROM orders WHERE id = $1`,
        [parsedId.data],
      );
      if (orderCheck.rowCount === 0) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }

      const logsRes = await pool.query<OrderAuditRow>(
        `SELECT l.id, l.order_id, l.actor_type, l.actor_user_id,
                COALESCE(l.actor_username_snapshot, su.username) AS actor_username,
                COALESCE(
                  NULLIF(BTRIM(l.actor_full_name), ''),
                  su.full_name,
                  CASE
                    WHEN l.actor_type = 'SYSTEM' THEN 'System Worker'
                    WHEN l.actor_type = 'GUEST' THEN 'Guest Customer'
                    ELSE COALESCE(l.actor_username_snapshot, 'Staff')
                  END
                ) AS actor_full_name,
                l.actor_role, l.action,
                l.before_snapshot_json, l.after_snapshot_json, l.metadata_json, l.created_at
         FROM order_audit_logs l
         LEFT JOIN staff_users su ON su.id = l.actor_user_id
         WHERE l.order_id = $1
         ORDER BY l.created_at ASC, l.id ASC`,
        [parsedId.data],
      );

      const logs: OrderAuditLogDto[] = logsRes.rows.map((row) => ({
        id: row.id,
        order_id: row.order_id,
        actor_type: row.actor_type,
        actor_user_id: row.actor_user_id,
        actor_username: row.actor_username,
        actor_full_name: row.actor_full_name,
        actor_role: row.actor_role,
        action: row.action,
        before_snapshot_json: row.before_snapshot_json,
        after_snapshot_json: row.after_snapshot_json,
        metadata_json: row.metadata_json,
        created_at:
          row.created_at instanceof Date
            ? row.created_at.toISOString()
            : new Date(row.created_at).toISOString(),
      }));

      return reply.code(200).send(logs);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/orders/:id/cancel',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const updated = await cancelUnpaidOrder(
        pool,
        redis,
        request.staffUser!,
        request.params.id,
        request.body,
      );
      return reply.code(200).send(updated);
    },
  );
}
