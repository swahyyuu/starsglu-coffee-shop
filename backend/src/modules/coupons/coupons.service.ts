import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  COUPON_CODE_REGEX,
  createCouponRequestSchema,
  uuidSchema,
  type CouponDto,
} from '@starsglu/contracts';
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

export async function listActiveCoupons(pool: Pool): Promise<CouponDto[]> {
  const res = await pool.query<CouponRow>(
    `SELECT id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
            max_uses, used_count, starts_at, expires_at, is_active
     FROM coupons
     WHERE is_active = TRUE
       AND starts_at <= NOW()
       AND expires_at >= NOW()
       AND (max_uses IS NULL OR used_count < max_uses)
     ORDER BY created_at DESC, code ASC`,
  );
  return res.rows.map(mapCouponRow);
}

export async function listAllCoupons(pool: Pool): Promise<CouponDto[]> {
  const res = await pool.query<CouponRow>(
    `SELECT id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
            max_uses, used_count, starts_at, expires_at, is_active
     FROM coupons
     ORDER BY created_at DESC, code ASC`,
  );
  return res.rows.map(mapCouponRow);
}

export async function createCoupon(pool: Pool, rawBody: unknown): Promise<CouponDto> {
  const data = createCouponRequestSchema.parse(rawBody);
  assertValidDateWindow(data.starts_at, data.expires_at);

  try {
    const res = await pool.query<CouponRow>(
      `INSERT INTO coupons (
         code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
         max_uses, starts_at, expires_at, is_active
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, $9)
       RETURNING id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
                 max_uses, used_count, starts_at, expires_at, is_active`,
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
           is_active = $10
       WHERE id = $1
       RETURNING id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
                 max_uses, used_count, starts_at, expires_at, is_active`,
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
            max_uses, used_count, starts_at, expires_at, is_active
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

  if (nextType === 'PERCENT' && nextValue > 100) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Percent discount cannot exceed 100.');
  }
  assertValidDateWindow(nextStartsAt, nextExpiresAt);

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
           is_active = $10
       WHERE id = $1
       RETURNING id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
                 max_uses, used_count, starts_at, expires_at, is_active`,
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
): Promise<CouponDto> {
  const normalizedCode = couponCode.trim().toUpperCase();
  const res = await client.query<CouponRow>(
    `SELECT id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
            max_uses, used_count, starts_at, expires_at, is_active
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

  await consumeCouponQuota(client, coupon.id);
  return mapCouponRow({ ...coupon, used_count: coupon.used_count + 1 });
}
