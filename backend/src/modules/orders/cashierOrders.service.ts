import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import {
  calculateCashChangeDenominations,
  calculateCouponDiscountIdr,
  calculateOrderTotals,
  createOrderRequestSchema,
  evaluateCouponConditions,
  formatWibDateTime,
  updateOrderItemsRequestSchema,
  updateOrderStatusRequestSchema,
  uuidSchema,
  type CouponDto,
  type DenominationCount,
  type OrderDto,
  type OrderItemOptionSnapshot,
  type StaffUserDto,
  type VerifyPaymentResponse,
} from '@starsglu/contracts';
import { withTransaction } from '../../infra/db.js';
import { AppError } from '../../infra/errors.js';
import {
  lockAndConsumeCoupon,
  mapCouponRow,
  restoreCouponQuota,
  type CouponRow,
} from '../coupons/coupons.service.js';
import { getServiceChargeIdr } from '../settings/settings.service.js';
import { generateInvoiceNumber, generateOrderCode } from './identifiers.js';
import { publishOrderEvent } from './orderEvents.js';
import {
  defaultPaymentGatewayAdapter,
  type PaymentGatewayAdapter,
} from './paymentGateway.js';
import {
  computeOrderIdempotencyHash,
  findIdempotentOrderReplay,
  insertOrderWithUniqueCode,
  loadOrdersByIds,
  resolveAndValidateOrderItems,
  UNPAID_ORDER_EXPIRY_MS,
} from './orders.service.js';

interface LockedOrderRow {
  id: string;
  slip_code: string;
  receipt_lookup_code: string | null;
  source: 'CUSTOMER_QR' | 'CASHIER_WALK_IN';
  table_code: string;
  customer_name: string;
  order_status: OrderDto['order_status'];
  payment_status: OrderDto['payment_status'];
  payment_method: OrderDto['payment_method'];
  coupon_id: string | null;
  coupon_code_snapshot: string | null;
  subtotal_idr: number;
  discount_idr: number;
  service_charge_idr: number;
  taxable_idr: number;
  tax_idr: number;
  pre_rounding_total_idr: number;
  rounding_adjustment_idr: number;
  unique_payment_code_idr: number;
  qris_wib_date: Date | string | null;
  final_total_idr: number;
}

interface ExistingOrderItemRow {
  product_id: string;
  product_name_snapshot: string;
  quantity: number;
  unit_total_idr: number;
  line_subtotal_idr: number;
  options_snapshot_json: OrderItemOptionSnapshot[];
  optional_request: string | null;
}

const verifyPaymentInputSchema = z.object({
  availability_confirmed: z.literal(true),
  confirmed_payment_method: z.enum(['QR', 'CASH']),
  apply_cash_rounding: z.boolean().default(false),
  cash_received_idr: z.number().int().min(0).nullable().optional(),
  payment_reference: z.string().trim().max(64).nullable().optional(),
});

const ALLOWED_FULFILLMENT_NEXT: Record<string, 'IN_PROGRESS' | 'READY' | 'COMPLETED'> = {
  PAID: 'IN_PROGRESS',
  IN_PROGRESS: 'READY',
  READY: 'COMPLETED',
};

function assertValidOrderId(orderIdRaw: string): string {
  const parsed = uuidSchema.safeParse(orderIdRaw);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid order ID.');
  }
  return parsed.data;
}

async function lockOrderForUpdate(client: PoolClient, orderId: string): Promise<LockedOrderRow> {
  const res = await client.query<LockedOrderRow>(
    `SELECT id, slip_code, receipt_lookup_code, source, table_code, customer_name,
            order_status, payment_status, payment_method, coupon_id, coupon_code_snapshot,
            subtotal_idr, discount_idr, service_charge_idr, taxable_idr, tax_idr, pre_rounding_total_idr,
            rounding_adjustment_idr, unique_payment_code_idr, qris_wib_date::text AS qris_wib_date,
            final_total_idr
     FROM orders
     WHERE id = $1
     FOR UPDATE`,
    [orderId],
  );
  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  }
  return row;
}

async function assertActiveTableCode(client: PoolClient, tableCode: string): Promise<void> {
  const res = await client.query<{ table_code: string }>(
    `SELECT table_code
     FROM cafe_tables
     WHERE table_code = $1 AND is_active = TRUE`,
    [tableCode],
  );
  if (res.rowCount === 0) {
    throw new AppError(400, 'INVALID_TABLE_CODE', 'Selected table is invalid or inactive.');
  }
}

export async function listCashierOrders(pool: Pool): Promise<OrderDto[]> {
  const res = await pool.query<{ id: string }>(
    `SELECT id
     FROM orders
     WHERE order_status IN ('WAITING_PAYMENT', 'PAID', 'IN_PROGRESS', 'READY')
        OR (
          order_status = 'COMPLETED'
          AND (updated_at AT TIME ZONE 'Asia/Jakarta')::date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date
        )
     ORDER BY
       CASE WHEN order_status = 'PAID' THEN 0 ELSE 1 END ASC,
       CASE WHEN order_status = 'PAID' THEN COALESCE(paid_at, created_at) END ASC NULLS LAST,
       CASE WHEN order_status = 'PAID' THEN created_at END ASC NULLS LAST,
       created_at DESC`,
  );
  return loadOrdersByIds(
    pool,
    res.rows.map((row) => row.id),
  );
}

export async function createWalkInOrder(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  rawBody: unknown,
  idempotencyKey?: string | null,
  paymentGateway: PaymentGatewayAdapter = defaultPaymentGatewayAdapter,
): Promise<{ order: OrderDto; isIdempotentReplay: boolean }> {
  let validatedIdempotencyKey: string | null = null;
  if (idempotencyKey && idempotencyKey.trim() !== '') {
    const parsedKey = uuidSchema.safeParse(idempotencyKey.trim());
    if (!parsedKey.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Idempotency-Key header must be a valid UUID.');
    }
    validatedIdempotencyKey = parsedKey.data;
  }

  const payload = createOrderRequestSchema.parse(rawBody);
  const idempotencyPayloadHash = validatedIdempotencyKey
    ? computeOrderIdempotencyHash(`cashier:${actor.id}`, payload)
    : null;

  const formatReplayOrder = async (existingOrder: OrderDto): Promise<{ order: OrderDto; isIdempotentReplay: boolean }> => {
    if (
      existingOrder.payment_method === 'QR' &&
      existingOrder.order_status === 'WAITING_PAYMENT'
    ) {
      const qrisCharge = await paymentGateway.createQrisCharge(existingOrder);
      return {
        order: { ...existingOrder, qris_charge: qrisCharge },
        isIdempotentReplay: true,
      };
    }
    return { order: existingOrder, isIdempotentReplay: true };
  };

  if (validatedIdempotencyKey && idempotencyPayloadHash) {
    const existingOrder = await findIdempotentOrderReplay(
      pool,
      validatedIdempotencyKey,
      idempotencyPayloadHash,
    );
    if (existingOrder) {
      return formatReplayOrder(existingOrder);
    }
  }

  let createdOrder: OrderDto;
  try {
    createdOrder = await withTransaction(pool, async (client) => {
      await assertActiveTableCode(client, payload.table_code);
      const { lines, subtotalIdr } = await resolveAndValidateOrderItems(client, payload.items);
      const serviceChargeIdr = await getServiceChargeIdr(client);
      const cartItemsForCoupon = lines.map((line) => ({
        product_id: line.product_id,
        category_id: line.category_id,
        category_name: line.category_name_snapshot,
        quantity: line.quantity,
      }));

      let couponId: string | null = null;
      let couponCodeSnapshot: string | null = null;
      let discountIdr = 0;

      if (payload.coupon_code) {
        const coupon = await lockAndConsumeCoupon(
          client,
          payload.coupon_code,
          subtotalIdr,
          cartItemsForCoupon,
        );
        couponId = coupon.id;
        couponCodeSnapshot = coupon.code;
        discountIdr = calculateCouponDiscountIdr(subtotalIdr, coupon);
      }

      const orderId = crypto.randomUUID();
      const createdAt = new Date();
      const expiresAt = new Date(createdAt.getTime() + UNPAID_ORDER_EXPIRY_MS);

      const { orderCode, totals } = await insertOrderWithUniqueCode(client, {
        orderId,
        source: 'CASHIER_WALK_IN',
        tableCode: payload.table_code,
        customerName: payload.customer_name,
        paymentMethod: payload.payment_method,
        couponId,
        couponCodeSnapshot,
        subtotalIdr,
        discountIdr,
        serviceChargeIdr,
        idempotencyKey: validatedIdempotencyKey,
        idempotencyPayloadHash,
        guestSessionId: null,
        createdAt,
        expiresAt,
      });

      for (const line of lines) {
        await client.query(
          `INSERT INTO order_items (
             order_id, product_id, category_name_snapshot, product_name_snapshot,
             unit_base_price_idr, options_snapshot_json, unit_total_idr, quantity,
             line_subtotal_idr, optional_request
           ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)`,
          [
            orderId,
            line.product_id,
            line.category_name_snapshot,
            line.product_name_snapshot,
            line.unit_base_price_idr,
            JSON.stringify(line.options_snapshot_json),
            line.unit_total_idr,
            line.quantity,
            line.line_subtotal_idr,
            line.optional_request,
          ],
        );
      }

      await client.query(
        `INSERT INTO order_audit_logs (
           order_id, actor_type, actor_user_id, actor_full_name, actor_role, action,
           before_snapshot_json, after_snapshot_json, metadata_json
         ) VALUES ($1, 'STAFF', $2, $3, $4, 'ORDER_CREATED', NULL, $5::jsonb, $6::jsonb)`,
        [
          orderId,
          actor.id,
          actor.full_name,
          actor.role,
          JSON.stringify({
            order_code: orderCode,
            order_status: 'WAITING_PAYMENT',
            items_count: lines.length,
            final_total_idr: totals.final_total_idr,
          }),
          JSON.stringify({
            source: 'CASHIER_WALK_IN',
            table_code: payload.table_code,
            payment_method: payload.payment_method,
            coupon_code: couponCodeSnapshot,
          }),
        ],
      );

      const [loaded] = await loadOrdersByIds(client, [orderId]);
      return loaded!;
    });
  } catch (err) {
    const pgErr = err as { code?: string; constraint?: string };
    if (
      validatedIdempotencyKey &&
      idempotencyPayloadHash &&
      pgErr.code === '23505' &&
      pgErr.constraint?.includes('idempotency_key')
    ) {
      const existingOrder = await findIdempotentOrderReplay(
        pool,
        validatedIdempotencyKey,
        idempotencyPayloadHash,
      );
      if (existingOrder) {
        return formatReplayOrder(existingOrder);
      }
    }
    throw err;
  }

  const qrisCharge =
    createdOrder.payment_method === 'QR' && createdOrder.order_status === 'WAITING_PAYMENT'
      ? await paymentGateway.createQrisCharge(createdOrder)
      : null;

  await publishOrderEvent(redis, {
    type: 'ORDER_CREATED',
    order_id: createdOrder.id,
    timestamp: new Date().toISOString(),
  });

  return {
    order: qrisCharge ? { ...createdOrder, qris_charge: qrisCharge } : createdOrder,
    isIdempotentReplay: false,
  };
}

export async function updateUnpaidOrderItems(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  orderIdRaw: string,
  rawBody: unknown,
): Promise<OrderDto> {
  const orderId = assertValidOrderId(orderIdRaw);

  if (
    rawBody &&
    typeof rawBody === 'object' &&
    'items' in rawBody &&
    Array.isArray((rawBody as { items?: unknown }).items) &&
    (rawBody as { items: unknown[] }).items.length === 0
  ) {
    throw new AppError(400, 'EMPTY_ORDER_ITEMS', 'Order must contain at least one item.');
  }

  const payload = updateOrderItemsRequestSchema.parse(rawBody);

  const updatedOrder = await withTransaction(pool, async (client) => {
    const order = await lockOrderForUpdate(client, orderId);
    if (order.payment_status !== 'UNPAID' || order.order_status !== 'WAITING_PAYMENT') {
      throw new AppError(409, 'ORDER_IMMUTABLE', 'Paid or closed orders cannot be edited.');
    }

    const nextTableCode = payload.table_code ?? order.table_code;
    const nextCustomerName = payload.customer_name ?? order.customer_name;
    if (payload.table_code !== undefined) {
      await assertActiveTableCode(client, nextTableCode);
    }

    const existingItemsRes = await client.query<ExistingOrderItemRow>(
      `SELECT product_id, product_name_snapshot, quantity, unit_total_idr,
              line_subtotal_idr, options_snapshot_json, optional_request
       FROM order_items
       WHERE order_id = $1
       ORDER BY id ASC`,
      [orderId],
    );

    const beforeSnapshot = {
      table_code: order.table_code,
      customer_name: order.customer_name,
      coupon_code: order.coupon_code_snapshot,
      subtotal_idr: order.subtotal_idr,
      discount_idr: order.discount_idr,
      tax_idr: order.tax_idr,
      final_total_idr: order.final_total_idr,
      items: existingItemsRes.rows.map((item) => ({
        product_id: item.product_id,
        name: item.product_name_snapshot,
        qty: item.quantity,
        unit_total_idr: item.unit_total_idr,
        line_subtotal_idr: item.line_subtotal_idr,
      })),
    };

    const { lines, subtotalIdr } = await resolveAndValidateOrderItems(client, payload.items);
    const cartItemsForCoupon = lines.map((line) => ({
      product_id: line.product_id,
      category_id: line.category_id,
      category_name: line.category_name_snapshot,
      quantity: line.quantity,
    }));

    let activeCoupon: CouponDto | null = null;
    let couponDetachedReason: string | null = null;

    const requestedCoupon =
      payload.coupon_code === undefined
        ? undefined
        : payload.coupon_code === null
          ? null
          : payload.coupon_code.trim().toUpperCase();

    if (requestedCoupon === null) {
      if (order.coupon_id) {
        await restoreCouponQuota(client, order.coupon_id);
      }
    } else if (
      requestedCoupon === undefined ||
      (order.coupon_code_snapshot && requestedCoupon === order.coupon_code_snapshot)
    ) {
      // Keeping existing coupon (if any): lock and auto-revalidate min subtotal, T&C rules & validity
      if (order.coupon_id) {
        const couponRes = await client.query<CouponRow>(
          `SELECT id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
                  max_uses, used_count, starts_at, expires_at, is_active,
                  terms_description, conditions_json
           FROM coupons
           WHERE id = $1
           FOR UPDATE`,
          [order.coupon_id],
        );
        const existingCoupon = couponRes.rows[0];
        if (!existingCoupon) {
          couponDetachedReason = 'Coupon detached: coupon no longer exists.';
        } else {
          const nowMs = Date.now();
          const startsMs = new Date(existingCoupon.starts_at).getTime();
          const expiresMs = new Date(existingCoupon.expires_at).getTime();
          const conditions = Array.isArray(existingCoupon.conditions_json)
            ? existingCoupon.conditions_json
            : [];
          const condEval = evaluateCouponConditions(conditions, cartItemsForCoupon);

          if (!existingCoupon.is_active || nowMs < startsMs || nowMs > expiresMs) {
            await restoreCouponQuota(client, existingCoupon.id);
            couponDetachedReason = `Coupon ${existingCoupon.code} detached: coupon is no longer active.`;
          } else if (subtotalIdr < existingCoupon.min_subtotal_idr) {
            await restoreCouponQuota(client, existingCoupon.id);
            couponDetachedReason = `Coupon ${existingCoupon.code} detached: edited subtotal fell below minimum spend (${existingCoupon.min_subtotal_idr} IDR).`;
          } else if (!condEval.eligible) {
            await restoreCouponQuota(client, existingCoupon.id);
            const missingLabels = condEval.unmet_conditions
              .map((u) => `min ${u.required_qty}x ${u.target_label}`)
              .join(', ');
            couponDetachedReason = `Coupon ${existingCoupon.code} detached: order no longer meets requirements (${missingLabels}).`;
          } else {
            activeCoupon = mapCouponRow(existingCoupon);
          }
        }
      }
    } else {
      // Switching to a new coupon code
      if (order.coupon_id) {
        await restoreCouponQuota(client, order.coupon_id);
      }
      activeCoupon = await lockAndConsumeCoupon(
        client,
        requestedCoupon,
        subtotalIdr,
        cartItemsForCoupon,
      );
    }

    const discountIdr = calculateCouponDiscountIdr(subtotalIdr, activeCoupon);
    const totals = calculateOrderTotals(
      subtotalIdr,
      discountIdr,
      order.payment_method,
      false,
      order.service_charge_idr,
      order.payment_method === 'QR' ? order.unique_payment_code_idr : 0,
    );

    await client.query(
      `UPDATE orders
       SET table_code = $2,
           customer_name = $3,
           coupon_id = $4,
           coupon_code_snapshot = $5,
           subtotal_idr = $6,
           discount_idr = $7,
           service_charge_idr = $8,
           taxable_idr = $9,
           tax_idr = $10,
           pre_rounding_total_idr = $11,
           rounding_adjustment_idr = 0,
           final_total_idr = $12,
           updated_at = NOW()
       WHERE id = $1`,
      [
        orderId,
        nextTableCode,
        nextCustomerName,
        activeCoupon?.id ?? null,
        activeCoupon?.code ?? null,
        totals.subtotal_idr,
        totals.discount_idr,
        totals.service_charge_idr,
        totals.taxable_idr,
        totals.tax_idr,
        totals.pre_rounding_total_idr,
        totals.final_total_idr,
      ],
    );

    await client.query(`DELETE FROM order_items WHERE order_id = $1`, [orderId]);
    for (const line of lines) {
      await client.query(
        `INSERT INTO order_items (
           order_id, product_id, category_name_snapshot, product_name_snapshot,
           unit_base_price_idr, options_snapshot_json, unit_total_idr, quantity,
           line_subtotal_idr, optional_request
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)`,
        [
          orderId,
          line.product_id,
          line.category_name_snapshot,
          line.product_name_snapshot,
          line.unit_base_price_idr,
          JSON.stringify(line.options_snapshot_json),
          line.unit_total_idr,
          line.quantity,
          line.line_subtotal_idr,
          line.optional_request,
        ],
      );
    }

    const afterSnapshot = {
      table_code: nextTableCode,
      customer_name: nextCustomerName,
      coupon_code: activeCoupon?.code ?? null,
      subtotal_idr: totals.subtotal_idr,
      discount_idr: totals.discount_idr,
      tax_idr: totals.tax_idr,
      final_total_idr: totals.final_total_idr,
      items: lines.map((line) => ({
        product_id: line.product_id,
        name: line.product_name_snapshot,
        qty: line.quantity,
        unit_total_idr: line.unit_total_idr,
        line_subtotal_idr: line.line_subtotal_idr,
      })),
    };

    await client.query(
      `INSERT INTO order_audit_logs (
         order_id, actor_type, actor_user_id, actor_full_name, actor_role, action,
         before_snapshot_json, after_snapshot_json, metadata_json
       ) VALUES ($1, 'STAFF', $2, $3, $4, 'ORDER_EDITED_BY_CASHIER', $5::jsonb, $6::jsonb, $7::jsonb)`,
      [
        orderId,
        actor.id,
        actor.full_name,
        actor.role,
        JSON.stringify(beforeSnapshot),
        JSON.stringify(afterSnapshot),
        couponDetachedReason ? JSON.stringify({ coupon_detached_reason: couponDetachedReason }) : null,
      ],
    );

    const [loaded] = await loadOrdersByIds(client, [orderId]);
    return {
      ...loaded!,
      ...(couponDetachedReason ? { coupon_detached_reason: couponDetachedReason } : {}),
    };
  });

  await publishOrderEvent(redis, {
    type: 'ORDER_UPDATED',
    order_id: updatedOrder.id,
    timestamp: new Date().toISOString(),
  });

  return updatedOrder;
}

export async function verifyOrderPayment(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  orderIdRaw: string,
  rawBody: unknown,
): Promise<VerifyPaymentResponse> {
  const orderId = assertValidOrderId(orderIdRaw);

  if (!rawBody || typeof rawBody !== 'object') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid payment verification payload.');
  }
  if ((rawBody as Record<string, unknown>).availability_confirmed !== true) {
    throw new AppError(
      400,
      'AVAILABILITY_CONFIRMATION_REQUIRED',
      'Face-to-face item availability confirmation is required.',
    );
  }

  const parsed = verifyPaymentInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid payment verification payload.',
      { issues: parsed.error.issues },
    );
  }
  const payload = parsed.data;

  const result = await withTransaction(pool, async (client) => {
    const order = await lockOrderForUpdate(client, orderId);
    if (order.payment_status === 'PAID') {
      throw new AppError(409, 'ALREADY_PAID', 'This order has already been paid.');
    }
    if (order.order_status !== 'WAITING_PAYMENT') {
      throw new AppError(
        409,
        'ORDER_NOT_PAYABLE',
        'Only WAITING_PAYMENT orders can be settled.',
      );
    }

    const [snapshotOrder] = await loadOrdersByIds(client, [orderId]);
    const effectiveApplyRounding =
      payload.confirmed_payment_method === 'CASH' ? payload.apply_cash_rounding : false;
    const effectiveUniqueCodeIdr =
      payload.confirmed_payment_method === 'QR' ? order.unique_payment_code_idr : 0;
    const effectiveQrisWibDate =
      payload.confirmed_payment_method === 'QR' && effectiveUniqueCodeIdr > 0
        ? order.qris_wib_date
        : null;

    const totals = calculateOrderTotals(
      order.subtotal_idr,
      order.discount_idr,
      payload.confirmed_payment_method,
      effectiveApplyRounding,
      order.service_charge_idr,
      effectiveUniqueCodeIdr,
    );
    const netProductSalesIdr = totals.subtotal_idr - totals.discount_idr;

    let cashReceivedIdr: number | null = null;
    let cashChangeIdr: number | null = null;
    let denominations: DenominationCount[] = [];
    let unbreakableRemainderIdr = 0;

    if (payload.confirmed_payment_method === 'CASH') {
      if (
        payload.cash_received_idr === null ||
        payload.cash_received_idr === undefined ||
        payload.cash_received_idr < totals.final_total_idr
      ) {
        throw new AppError(
          400,
          'INSUFFICIENT_CASH',
          'Cash received must be greater than or equal to the final total.',
        );
      }
      const breakdown = calculateCashChangeDenominations(
        payload.cash_received_idr,
        totals.final_total_idr,
      );
      cashReceivedIdr = payload.cash_received_idr;
      cashChangeIdr = breakdown.change_idr;
      denominations = breakdown.denominations;
      unbreakableRemainderIdr = breakdown.unbreakable_remainder_idr;
    }

    const paidAt = new Date();
    let receiptLookupCode = '';
    let invoiceNumber = '';
    let settled = false;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      // Rule A1: reuse the code minted at order creation (legacy NULL rows fall back to a fresh one).
      receiptLookupCode = order.receipt_lookup_code ?? generateOrderCode();
      invoiceNumber = generateInvoiceNumber(paidAt);

      await client.query('SAVEPOINT sp_verify_invoice');
      try {
        await client.query(
          `UPDATE orders
           SET payment_method = $2,
               payment_status = 'PAID',
               order_status = 'PAID',
               receipt_lookup_code = $3,
               rounding_adjustment_idr = $4,
               unique_payment_code_idr = $5,
               qris_wib_date = $6::date,
               final_total_idr = $7,
               paid_at = $8,
               updated_at = $8
           WHERE id = $1`,
          [
            orderId,
            payload.confirmed_payment_method,
            receiptLookupCode,
            totals.rounding_adjustment_idr,
            totals.unique_payment_code_idr,
            effectiveQrisWibDate,
            totals.final_total_idr,
            paidAt,
          ],
        );

        await client.query(
          `INSERT INTO invoices (
             order_id, invoice_number, receipt_lookup_code, customer_name, table_code,
             payment_method, subtotal_idr, discount_idr, service_charge_idr, net_product_sales_idr,
             tax_11_idr, rounding_nominal_idr, unique_payment_code_idr, final_total_idr,
             cash_received_idr, cash_change_idr, payment_reference, cashier_user_id,
             items_snapshot_json, issued_at
           ) VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, $9, $10,
             $11, $12, $13, $14,
             $15, $16, $17, $18,
             $19::jsonb, $20
           )`,
          [
            orderId,
            invoiceNumber,
            receiptLookupCode,
            order.customer_name,
            order.table_code,
            payload.confirmed_payment_method,
            totals.subtotal_idr,
            totals.discount_idr,
            totals.service_charge_idr,
            netProductSalesIdr,
            totals.tax_idr,
            totals.rounding_adjustment_idr,
            totals.unique_payment_code_idr,
            totals.final_total_idr,
            cashReceivedIdr,
            cashChangeIdr,
            payload.payment_reference ?? null,
            actor.id,
            JSON.stringify(snapshotOrder?.items ?? []),
            paidAt,
          ],
        );

        await client.query('RELEASE SAVEPOINT sp_verify_invoice');
        settled = true;
        break;
      } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT sp_verify_invoice');
        const pgErr = err as { code?: string; constraint?: string };
        if (
          pgErr.code === '23505' &&
          (pgErr.constraint?.includes('receipt_lookup') ||
            pgErr.constraint?.includes('invoice_number'))
        ) {
          continue;
        }
        throw err;
      }
    }

    if (!settled) {
      throw new AppError(
        500,
        'INVOICE_GENERATION_FAILED',
        'Unable to allocate unique receipt and invoice identifiers.',
      );
    }

    await client.query(
      `INSERT INTO order_audit_logs (
         order_id, actor_type, actor_user_id, actor_full_name, actor_role, action,
         before_snapshot_json, after_snapshot_json, metadata_json
       ) VALUES ($1, 'STAFF', $2, $3, $4, 'PAYMENT_VERIFIED', $5::jsonb, $6::jsonb, $7::jsonb)`,
      [
        orderId,
        actor.id,
        actor.full_name,
        actor.role,
        JSON.stringify({ order_status: 'WAITING_PAYMENT', payment_status: 'UNPAID' }),
        JSON.stringify({
          order_status: 'PAID',
          payment_status: 'PAID',
          receipt_lookup_code: receiptLookupCode,
          invoice_number: invoiceNumber,
          rounding_adjustment_idr: totals.rounding_adjustment_idr,
          unique_payment_code_idr: totals.unique_payment_code_idr,
          final_total_idr: totals.final_total_idr,
        }),
        JSON.stringify({
          payment_method: payload.confirmed_payment_method,
          dibuletin: effectiveApplyRounding,
          cash_received_idr: cashReceivedIdr,
          cash_change_idr: cashChangeIdr,
        }),
      ],
    );

    const [loaded] = await loadOrdersByIds(client, [orderId]);
    return {
      order: loaded!,
      invoice: loaded!.invoice!,
      denominations,
      unbreakable_remainder_idr: unbreakableRemainderIdr,
    };
  });

  await publishOrderEvent(redis, {
    type: 'ORDER_PAID',
    order_id: result.order.id,
    timestamp: new Date().toISOString(),
  });

  return result;
}

const cancelReasonSchema = z.object({
  cancel_reason: z.string().trim().min(2).max(200),
});

export async function cancelUnpaidOrder(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  orderIdRaw: string,
  rawBody: unknown,
): Promise<OrderDto> {
  const orderId = assertValidOrderId(orderIdRaw);
  const parsed = cancelReasonSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'cancel_reason is required when cancelling an order',
    );
  }
  const cancelReason = parsed.data.cancel_reason;

  const updatedOrder = await withTransaction(pool, async (client) => {
    const order = await lockOrderForUpdate(client, orderId);
    if (order.payment_status !== 'UNPAID' || order.order_status !== 'WAITING_PAYMENT') {
      throw new AppError(409, 'ORDER_IMMUTABLE', 'Paid or closed orders cannot be cancelled.');
    }

    if (order.coupon_id) {
      await restoreCouponQuota(client, order.coupon_id);
    }

    await client.query(
      `UPDATE orders
       SET order_status = 'CANCELLED',
           cancel_reason = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [orderId, cancelReason],
    );

    await client.query(
      `INSERT INTO order_audit_logs (
         order_id, actor_type, actor_user_id, actor_full_name, actor_role, action,
         before_snapshot_json, after_snapshot_json, metadata_json
       ) VALUES ($1, 'STAFF', $2, $3, $4, 'ORDER_CANCELLED', $5::jsonb, $6::jsonb, $7::jsonb)`,
      [
        orderId,
        actor.id,
        actor.full_name,
        actor.role,
        JSON.stringify({ order_status: order.order_status, payment_status: order.payment_status }),
        JSON.stringify({ order_status: 'CANCELLED', cancel_reason: cancelReason }),
        JSON.stringify({
          actor_username: actor.username,
          cancelled_at_wib: formatWibDateTime(new Date()),
        }),
      ],
    );

    const [loaded] = await loadOrdersByIds(client, [orderId]);
    return loaded!;
  });

  await publishOrderEvent(redis, {
    type: 'ORDER_CANCELLED',
    order_id: updatedOrder.id,
    timestamp: new Date().toISOString(),
  });

  return updatedOrder;
}

export async function transitionCashierOrderStatus(
  pool: Pool,
  redis: Redis,
  actor: StaffUserDto,
  orderIdRaw: string,
  rawBody: unknown,
): Promise<OrderDto> {
  const orderId = assertValidOrderId(orderIdRaw);
  const payload = updateOrderStatusRequestSchema.parse(rawBody);

  if (payload.order_status === 'CANCELLED') {
    return cancelUnpaidOrder(pool, redis, actor, orderId, {
      cancel_reason: payload.cancel_reason,
    });
  }

  const updatedOrder = await withTransaction(pool, async (client) => {
    const order = await lockOrderForUpdate(client, orderId);

    if (order.payment_status !== 'PAID' || order.order_status === 'WAITING_PAYMENT') {
      throw new AppError(
        409,
        'PAYMENT_REQUIRED',
        'Order must be paid before advancing kitchen fulfillment status.',
      );
    }
    if (order.order_status === 'CANCELLED') {
      throw new AppError(409, 'ORDER_IMMUTABLE', 'Cancelled orders cannot change status.');
    }
    if (ALLOWED_FULFILLMENT_NEXT[order.order_status] !== payload.order_status) {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Cannot transition order from ${order.order_status} to ${payload.order_status}.`,
      );
    }

    await client.query(
      `UPDATE orders
       SET order_status = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [orderId, payload.order_status],
    );

    await client.query(
      `INSERT INTO order_audit_logs (
         order_id, actor_type, actor_user_id, actor_full_name, actor_role, action,
         before_snapshot_json, after_snapshot_json, metadata_json
       ) VALUES ($1, 'STAFF', $2, $3, $4, 'ORDER_STATUS_CHANGED', $5::jsonb, $6::jsonb, NULL)`,
      [
        orderId,
        actor.id,
        actor.full_name,
        actor.role,
        JSON.stringify({ order_status: order.order_status }),
        JSON.stringify({ order_status: payload.order_status }),
      ],
    );

    const [loaded] = await loadOrdersByIds(client, [orderId]);
    return loaded!;
  });

  await publishOrderEvent(redis, {
    type: 'ORDER_STATUS_CHANGED',
    order_id: updatedOrder.id,
    timestamp: new Date().toISOString(),
  });

  return updatedOrder;
}
