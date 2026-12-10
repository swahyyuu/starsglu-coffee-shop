import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  COUPON_CODE_REGEX,
  couponConditionRuleSchema,
  createCouponRequestSchema,
  evaluateCouponConditions,
  uuidSchema,
  type CouponConditionCartItem,
  type CouponConditionRule,
  type CouponDto,
  type DeleteCouponResponse,
  type StaffUserDto,
} from '@starsglu/contracts';
import { withTransaction } from '../../infra/db.js';
import { AppError } from '../../infra/errors.js';

export interface CouponRow {
  id: string;
  code: string;
  discount_type: 'PERCENT' | 'FIXED';
  discount_value: number;
  min_subtotal_idr: number;
  max_discount_idr: number | null;
  max_uses: number | null;
  used_count: number;
  starts_at: Date | string;
  expires_at: Date | string;
  is_active: boolean;
  terms_description: string | null;
  conditions_json: CouponConditionRule[];
}

const patchCouponSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(COUPON_CODE_REGEX).optional(),
    discount_type: z.enum(['PERCENT', 'FIXED']).optional(),
    discount_value: z.number().int().positive().optional(),
    min_subtotal_idr: z.number().int().min(0).optional(),
    max_discount_idr: z.number().int().positive().nullable().optional(),
    max_uses: z.number().int().positive().nullable().optional(),
    starts_at: z.string().min(1).optional(),
    expires_at: z.string().min(1).optional(),
    is_active: z.boolean().optional(),
    terms_description: z.string().trim().max(300).nullable().optional(),
    conditions_json: z.array(couponConditionRuleSchema).max(10).optional(),
  })
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one coupon field must be provided.',
  });

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function mapCouponRow(row: CouponRow): CouponDto {
  return {
    id: row.id,
    code: row.code,
    discount_type: row.discount_type,
    discount_value: row.discount_value,
    min_subtotal_idr: row.min_subtotal_idr,
    max_discount_idr: row.max_discount_idr,
    max_uses: row.max_uses,
    used_count: row.used_count,
    starts_at: toIsoString(row.starts_at),
    expires_at: toIsoString(row.expires_at),
    is_active: row.is_active,
    terms_description: row.terms_description ?? null,
    conditions_json: Array.isArray(row.conditions_json) ? row.conditions_json : [],
  };
}

function assertValidCouponId(id: string): string {
  const parsed = uuidSchema.safeParse(id);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid coupon ID.');
  }
  return parsed.data;
}

function assertValidDateWindow(startsAtRaw: string, expiresAtRaw: string): void {
  const startsMs = Date.parse(startsAtRaw);
  const expiresMs = Date.parse(expiresAtRaw);
  if (Number.isNaN(startsMs) || Number.isNaN(expiresMs)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Coupon starts_at and expires_at must be valid timestamps.');
  }
  if (expiresMs <= startsMs) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Coupon expires_at must be after starts_at.');
  }
}

async function validateCouponConditionsTargets(
  db: Pool | PoolClient,
  conditions: ReadonlyArray<CouponConditionRule>,
): Promise<void> {
  if (conditions.length === 0) return;

  const categoryIds = Array.from(
    new Set(conditions.filter((c) => c.target_type === 'CATEGORY').map((c) => c.target_id)),
  );
  const productIds = Array.from(
    new Set(conditions.filter((c) => c.target_type === 'PRODUCT').map((c) => c.target_id)),
  );

  if (categoryIds.length > 0) {
    const catRes = await db.query<{ id: string }>(
      `SELECT id FROM categories WHERE id = ANY($1::uuid[])`,
      [categoryIds],
    );
    const found = new Set(catRes.rows.map((r) => r.id));
    const missing = categoryIds.find((id) => !found.has(id));
    if (missing) {
      throw new AppError(400, 'INVALID_COUPON_CONDITION', 'Referenced category in coupon conditions does not exist.');
    }
  }

  if (productIds.length > 0) {
    const prodRes = await db.query<{ id: string }>(
      `SELECT id FROM products WHERE id = ANY($1::uuid[]) AND archived_at IS NULL`,
      [productIds],
    );
    const found = new Set(prodRes.rows.map((r) => r.id));
    const missing = productIds.find((id) => !found.has(id));
    if (missing) {
      throw new AppError(400, 'INVALID_COUPON_CONDITION', 'Referenced product in coupon conditions does not exist.');
    }
  }
}

export async function listActiveCoupons(pool: Pool): Promise<CouponDto[]> {
  const res = await pool.query<CouponRow>(
    `SELECT id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
            max_uses, used_count, starts_at, expires_at, is_active,
            terms_description, conditions_json
     FROM coupons
     WHERE is_active = TRUE
       AND starts_at <= NOW()
       AND expires_at >= NOW()
     ORDER BY created_at DESC, code ASC`,
  );
  return res.rows.map(mapCouponRow);
}

export async function listAllCoupons(pool: Pool): Promise<CouponDto[]> {
  const res = await pool.query<CouponRow>(
    `SELECT id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
            max_uses, used_count, starts_at, expires_at, is_active,
            terms_description, conditions_json
     FROM coupons
     ORDER BY created_at DESC, code ASC`,
  );
  return res.rows.map(mapCouponRow);
}

export async function createCoupon(pool: Pool, rawBody: unknown): Promise<CouponDto> {
  const data = createCouponRequestSchema.parse(rawBody);
  assertValidDateWindow(data.starts_at, data.expires_at);
  await validateCouponConditionsTargets(pool, data.conditions_json);

  try {
    const res = await pool.query<CouponRow>(
      `INSERT INTO coupons (
         code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
         max_uses, starts_at, expires_at, is_active, terms_description, conditions_json
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, $9, $10, $11::jsonb)
       RETURNING id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
                 max_uses, used_count, starts_at, expires_at, is_active,
                 terms_description, conditions_json`,
      [
        data.code,
        data.discount_type,
        data.discount_value,
        data.min_subtotal_idr,
        data.max_discount_idr,
        data.max_uses,
        data.starts_at,
        data.expires_at,
        data.is_active,
        data.terms_description || null,
        JSON.stringify(data.conditions_json),
      ],
    );
    return mapCouponRow(res.rows[0]!);
  } catch (err) {
    const pgErr = err as { code?: string };
    if (pgErr.code === '23505') {
      throw new AppError(409, 'COUPON_EXISTS', `Coupon code ${data.code} already exists.`);
    }
    throw err;
  }
}

export async function updateCoupon(
  pool: Pool,
  rawId: string,
  rawBody: unknown,
): Promise<CouponDto> {
  const couponId = assertValidCouponId(rawId);
  const data = createCouponRequestSchema.parse(rawBody);
  assertValidDateWindow(data.starts_at, data.expires_at);
  await validateCouponConditionsTargets(pool, data.conditions_json);

  try {
    const res = await pool.query<CouponRow>(
      `UPDATE coupons
       SET code = $2,
           discount_type = $3,
           discount_value = $4,
           min_subtotal_idr = $5,
           max_discount_idr = $6,
           max_uses = $7,
           starts_at = $8::timestamptz,
           expires_at = $9::timestamptz,
           is_active = $10,
           terms_description = $11,
           conditions_json = $12::jsonb
       WHERE id = $1
       RETURNING id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
                 max_uses, used_count, starts_at, expires_at, is_active,
                 terms_description, conditions_json`,
      [
        couponId,
        data.code,
        data.discount_type,
        data.discount_value,
        data.min_subtotal_idr,
        data.max_discount_idr,
        data.max_uses,
        data.starts_at,
        data.expires_at,
        data.is_active,
        data.terms_description || null,
        JSON.stringify(data.conditions_json),
      ],
    );
    const row = res.rows[0];
    if (!row) {
      throw new AppError(404, 'COUPON_NOT_FOUND', 'Coupon not found.');
    }
    return mapCouponRow(row);
  } catch (err) {
    const pgErr = err as { code?: string };
    if (pgErr.code === '23505') {
      throw new AppError(409, 'COUPON_EXISTS', `Coupon code ${data.code} already exists.`);
    }
    throw err;
  }
}

export async function patchCoupon(
  pool: Pool,
  rawId: string,
  rawBody: unknown,
): Promise<CouponDto> {
  const couponId = assertValidCouponId(rawId);
  const patch = patchCouponSchema.parse(rawBody);

  const existingRes = await pool.query<CouponRow>(
    `SELECT id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
            max_uses, used_count, starts_at, expires_at, is_active,
            terms_description, conditions_json
     FROM coupons
     WHERE id = $1`,
    [couponId],
  );
  const existing = existingRes.rows[0];
  if (!existing) {
    throw new AppError(404, 'COUPON_NOT_FOUND', 'Coupon not found.');
  }

  const nextCode = patch.code ?? existing.code;
  const nextType = patch.discount_type ?? existing.discount_type;
  const nextValue = patch.discount_value ?? existing.discount_value;
  const nextMinSubtotal = patch.min_subtotal_idr ?? existing.min_subtotal_idr;
  const nextMaxDiscount =
    patch.max_discount_idr !== undefined ? patch.max_discount_idr : existing.max_discount_idr;
  const nextMaxUses = patch.max_uses !== undefined ? patch.max_uses : existing.max_uses;
  const nextStartsAt = patch.starts_at ?? toIsoString(existing.starts_at);
  const nextExpiresAt = patch.expires_at ?? toIsoString(existing.expires_at);
  const nextIsActive = patch.is_active ?? existing.is_active;
  const nextTerms =
    patch.terms_description !== undefined
      ? patch.terms_description || null
      : existing.terms_description;
  const nextConditions =
    patch.conditions_json !== undefined
      ? patch.conditions_json
      : Array.isArray(existing.conditions_json)
        ? existing.conditions_json
        : [];

  if (nextType === 'PERCENT' && nextValue > 100) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Percent discount cannot exceed 100.');
  }
  assertValidDateWindow(nextStartsAt, nextExpiresAt);
  if (patch.conditions_json !== undefined) {
    await validateCouponConditionsTargets(pool, nextConditions);
  }

  try {
    const res = await pool.query<CouponRow>(
      `UPDATE coupons
       SET code = $2,
           discount_type = $3,
           discount_value = $4,
           min_subtotal_idr = $5,
           max_discount_idr = $6,
           max_uses = $7,
           starts_at = $8::timestamptz,
           expires_at = $9::timestamptz,
           is_active = $10,
           terms_description = $11,
           conditions_json = $12::jsonb
       WHERE id = $1
       RETURNING id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
                 max_uses, used_count, starts_at, expires_at, is_active,
                 terms_description, conditions_json`,
      [
        couponId,
        nextCode,
        nextType,
        nextValue,
        nextMinSubtotal,
        nextMaxDiscount,
        nextMaxUses,
        nextStartsAt,
        nextExpiresAt,
        nextIsActive,
        nextTerms,
        JSON.stringify(nextConditions),
      ],
    );
    return mapCouponRow(res.rows[0]!);
  } catch (err) {
    const pgErr = err as { code?: string };
    if (pgErr.code === '23505') {
      throw new AppError(409, 'COUPON_EXISTS', `Coupon code ${nextCode} already exists.`);
    }
    throw err;
  }
}

export async function consumeCouponQuota(client: PoolClient, couponId: string): Promise<void> {
  const res = await client.query<{ id: string }>(
    `UPDATE coupons
     SET used_count = used_count + 1
     WHERE id = $1
       AND (max_uses IS NULL OR used_count < max_uses)
     RETURNING id`,
    [couponId],
  );
  if (res.rowCount === 0) {
    throw new AppError(409, 'COUPON_QUOTA_EXHAUSTED', 'Coupon has reached its usage limit.');
  }
}

export async function restoreCouponQuota(client: PoolClient, couponId: string): Promise<void> {
  await client.query(
    `UPDATE coupons
     SET used_count = GREATEST(0, used_count - 1)
     WHERE id = $1`,
    [couponId],
  );
}

export async function lockAndConsumeCoupon(
  client: PoolClient,
  couponCode: string,
  subtotalIdr: number,
  cartItems: ReadonlyArray<CouponConditionCartItem> = [],
): Promise<CouponDto> {
  const normalizedCode = couponCode.trim().toUpperCase();
  const res = await client.query<CouponRow>(
    `SELECT id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
            max_uses, used_count, starts_at, expires_at, is_active,
            terms_description, conditions_json
     FROM coupons
     WHERE code = $1
     FOR UPDATE`,
    [normalizedCode],
  );
  const coupon = res.rows[0];
  if (!coupon || !coupon.is_active) {
    throw new AppError(400, 'INVALID_COUPON', 'Coupon code is invalid or inactive.');
  }

  const nowMs = Date.now();
  const startsMs = new Date(coupon.starts_at).getTime();
  const expiresMs = new Date(coupon.expires_at).getTime();
  if (nowMs < startsMs || nowMs > expiresMs) {
    throw new AppError(400, 'INVALID_COUPON', 'Coupon code is not currently valid.');
  }

  if (subtotalIdr < coupon.min_subtotal_idr) {
    throw new AppError(
      400,
      'COUPON_MIN_SUBTOTAL_NOT_MET',
      `Minimum subtotal for ${coupon.code} is ${coupon.min_subtotal_idr} IDR.`,
    );
  }

  const conditions = Array.isArray(coupon.conditions_json) ? coupon.conditions_json : [];
  const evaluation = evaluateCouponConditions(conditions, cartItems);
  if (!evaluation.eligible) {
    const summary = evaluation.unmet_conditions
      .map((u) => `min ${u.required_qty}x ${u.target_label} (have ${u.current_qty})`)
      .join(', ');
    throw new AppError(
      400,
      'COUPON_CONDITIONS_NOT_MET',
      `Coupon ${coupon.code} requires: ${summary}.`,
      { unmet_conditions: evaluation.unmet_conditions },
    );
  }

  await consumeCouponQuota(client, coupon.id);
  return mapCouponRow({ ...coupon, used_count: coupon.used_count + 1 });
}

export async function deleteCoupon(
  pool: Pool,
  rawId: string,
  actor: Pick<StaffUserDto, 'id' | 'username' | 'full_name' | 'role'>,
): Promise<DeleteCouponResponse> {
  const couponId = assertValidCouponId(rawId);

  return withTransaction(pool, async (client) => {
    const existingRes = await client.query<{ id: string; code: string }>(
      `SELECT id, code
       FROM coupons
       WHERE id = $1
       FOR UPDATE`,
      [couponId],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new AppError(404, 'COUPON_NOT_FOUND', 'Coupon not found.');
    }

    // Historical orders keep their coupon_code_snapshot while orders.coupon_id becomes NULL (ON DELETE SET NULL).
    await client.query(`DELETE FROM coupons WHERE id = $1`, [couponId]);

    await client.query(
      `INSERT INTO coupon_audit_logs (
         coupon_id, coupon_code, actor_user_id, actor_username, actor_full_name, actor_role, action, summary
       ) VALUES ($1, $2, $3, $4, $5, $6, 'COUPON_DELETED', $7)`,
      [
        existing.id,
        existing.code,
        actor.id,
        actor.username,
        actor.full_name,
        actor.role,
        `Deleted coupon ${existing.code}`,
      ],
    );

    return {
      deleted: true,
      id: existing.id,
      code: existing.code,
    };
  });
}
