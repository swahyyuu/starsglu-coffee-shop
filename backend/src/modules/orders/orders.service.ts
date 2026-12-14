import crypto from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import type { Redis } from 'ioredis';
import {
  API_ERROR_CODES,
  calculateCouponDiscountIdr,
  calculateOrderTotals,
  createOrderRequestSchema,
  formatWibIsoDate,
  QRIS_UNIQUE_CODE_MAX,
  QRIS_UNIQUE_CODE_MIN,
  SGC_CODE_REGEX,
  stockValidationRequestSchema,
  uuidSchema,
  type CreateOrderRequest,
  type InvoiceDto,
  type OrderDto,
  type OrderItemDto,
  type OrderItemInput,
  type OrderItemOptionSnapshot,
  type OrderTotalsBreakdown,
  type StockValidationResponse,
  type UnavailableItem,
} from '@starsglu/contracts';
import { withTransaction } from '../../infra/db.js';
import { AppError } from '../../infra/errors.js';
import { orderLookupFailuresCounter } from '../../infra/metrics.js';
import { lockAndConsumeCoupon } from '../coupons/coupons.service.js';
import { getServiceChargeIdr } from '../settings/settings.service.js';
import { generateOrderCode } from './identifiers.js';
import { publishOrderEvent } from './orderEvents.js';

export const UNPAID_ORDER_EXPIRY_MS = 30 * 60_000;
const MAX_ACTIVE_UNPAID_PER_ACTOR = 2;
const LOOKUP_FAIL_WINDOW_SECONDS = 600;
const MAX_LOOKUP_FAILURES = 15;
export const GLOBAL_LOOKUP_FAIL_KEY = 'ratelimit:lookup-fail:global';
export const GLOBAL_LOOKUP_FAIL_ALERT_THRESHOLD = 100;

interface OrderRow {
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
  cancel_reason: string | null;
  expires_at: Date | string;
  paid_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface OrderItemRow {
  id: string;
  order_id: string;
  product_id: string;
  category_name_snapshot: string;
  product_name_snapshot: string;
  unit_base_price_idr: number;
  options_snapshot_json: OrderItemOptionSnapshot[];
  unit_total_idr: number;
  quantity: number;
  line_subtotal_idr: number;
  optional_request: string | null;
}

export interface InvoiceRow {
  id: string;
  order_id: string;
  invoice_number: string;
  receipt_lookup_code: string;
  customer_name: string;
  table_code: string;
  payment_method: 'QR' | 'CASH';
  subtotal_idr: number;
  discount_idr: number;
  service_charge_idr: number;
  net_product_sales_idr: number;
  tax_11_idr: number;
  rounding_nominal_idr: number;
  unique_payment_code_idr: number;
  final_total_idr: number;
  cash_received_idr: number | null;
  cash_change_idr: number | null;
  payment_reference: string | null;
  cashier_user_id: string;
  cashier_username: string | null;
  items_snapshot_json: OrderItemDto[];
  issued_at: Date | string;
}

interface ProductStockRow {
  id: string;
  category_id: string;
  name: string;
  category_name: string;
  price_idr: number;
  is_available: boolean;
}

interface OptionStockRow {
  option_id: string;
  product_id: string;
  group_id: string;
  group_name: string;
  selection_type: 'SINGLE' | 'MULTIPLE';
  option_name: string;
  price_delta_idr: number;
  is_available: boolean;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapOrderItemRow(row: OrderItemRow): OrderItemDto {
  return {
    id: row.id,
    order_id: row.order_id,
    product_id: row.product_id,
    category_name_snapshot: row.category_name_snapshot,
    product_name_snapshot: row.product_name_snapshot,
    unit_base_price_idr: row.unit_base_price_idr,
    options_snapshot_json: Array.isArray(row.options_snapshot_json)
      ? row.options_snapshot_json
      : [],
    unit_total_idr: row.unit_total_idr,
    quantity: row.quantity,
    line_subtotal_idr: row.line_subtotal_idr,
    optional_request: row.optional_request,
  };
}

export function mapInvoiceRow(row: InvoiceRow): InvoiceDto {
  return {
    id: row.id,
    order_id: row.order_id,
    invoice_number: row.invoice_number,
    receipt_lookup_code: row.receipt_lookup_code,
    customer_name: row.customer_name,
    table_code: row.table_code,
    payment_method: row.payment_method,
    subtotal_idr: row.subtotal_idr,
    discount_idr: row.discount_idr,
    service_charge_idr: row.service_charge_idr,
    net_product_sales_idr: row.net_product_sales_idr,
    tax_11_idr: row.tax_11_idr,
    rounding_nominal_idr: row.rounding_nominal_idr,
    unique_payment_code_idr: row.unique_payment_code_idr ?? 0,
    final_total_idr: row.final_total_idr,
    cash_received_idr: row.cash_received_idr,
    cash_change_idr: row.cash_change_idr,
    payment_reference: row.payment_reference,
    cashier_user_id: row.cashier_user_id,
    ...(row.cashier_username ? { cashier_username: row.cashier_username } : {}),
    items_snapshot_json: Array.isArray(row.items_snapshot_json) ? row.items_snapshot_json : [],
    issued_at: toIsoString(row.issued_at),
  };
}

export async function loadOrdersByIds(
  db: Pool | PoolClient,
  orderIds: string[],
): Promise<OrderDto[]> {
  if (orderIds.length === 0) return [];

  const ordersRes = await db.query<OrderRow>(
    `SELECT id, slip_code, receipt_lookup_code, source, table_code, customer_name,
            order_status, payment_status, payment_method, coupon_id, coupon_code_snapshot,
            subtotal_idr, discount_idr, service_charge_idr, taxable_idr, tax_idr, pre_rounding_total_idr,
            rounding_adjustment_idr, unique_payment_code_idr, qris_wib_date::text AS qris_wib_date,
            final_total_idr, cancel_reason, expires_at, paid_at, created_at, updated_at
     FROM orders
     WHERE id = ANY($1::uuid[])`,
    [orderIds],
  );
  const itemsRes = await db.query<OrderItemRow>(
    `SELECT id, order_id, product_id, category_name_snapshot, product_name_snapshot,
            unit_base_price_idr, options_snapshot_json, unit_total_idr, quantity,
            line_subtotal_idr, optional_request
     FROM order_items
     WHERE order_id = ANY($1::uuid[])
     ORDER BY id ASC`,
    [orderIds],
  );
  const invoicesRes = await db.query<InvoiceRow>(
    `SELECT i.id, i.order_id, i.invoice_number, i.receipt_lookup_code, i.customer_name,
            i.table_code, i.payment_method, i.subtotal_idr, i.discount_idr, i.service_charge_idr,
            i.net_product_sales_idr, i.tax_11_idr, i.rounding_nominal_idr, i.unique_payment_code_idr,
            i.final_total_idr, i.cash_received_idr, i.cash_change_idr,
            i.payment_reference, i.cashier_user_id,
            COALESCE(i.cashier_username_snapshot, su.username) AS cashier_username,
            i.items_snapshot_json, i.issued_at
     FROM invoices i
     LEFT JOIN staff_users su ON su.id = i.cashier_user_id
     WHERE i.order_id = ANY($1::uuid[])`,
    [orderIds],
  );

  const itemsByOrder = new Map<string, OrderItemDto[]>();
  for (const row of itemsRes.rows) {
    const list = itemsByOrder.get(row.order_id) ?? [];
    list.push(mapOrderItemRow(row));
    itemsByOrder.set(row.order_id, list);
  }

  const invoiceByOrder = new Map<string, InvoiceDto>();
  for (const row of invoicesRes.rows) {
    invoiceByOrder.set(row.order_id, mapInvoiceRow(row));
  }

  const orderById = new Map<string, OrderDto>();
  for (const row of ordersRes.rows) {
    orderById.set(row.id, {
      id: row.id,
      slip_code: row.slip_code,
      receipt_lookup_code: row.receipt_lookup_code,
      source: row.source,
      table_code: row.table_code,
      customer_name: row.customer_name,
      order_status: row.order_status,
      payment_status: row.payment_status,
      payment_method: row.payment_method,
      coupon_id: row.coupon_id,
      coupon_code_snapshot: row.coupon_code_snapshot,
      subtotal_idr: row.subtotal_idr,
      discount_idr: row.discount_idr,
      service_charge_idr: row.service_charge_idr,
      taxable_idr: row.taxable_idr,
      tax_idr: row.tax_idr,
      pre_rounding_total_idr: row.pre_rounding_total_idr,
      rounding_adjustment_idr: row.rounding_adjustment_idr,
      unique_payment_code_idr: row.unique_payment_code_idr ?? 0,
      qris_wib_date:
        row.qris_wib_date === null
          ? null
          : typeof row.qris_wib_date === 'string'
            ? row.qris_wib_date.slice(0, 10)
            : formatWibIsoDate(row.qris_wib_date),
      total_payable_idr: row.final_total_idr,
      final_total_idr: row.final_total_idr,
      cancel_reason: row.cancel_reason,
      expires_at: toIsoString(row.expires_at),
      paid_at: row.paid_at ? toIsoString(row.paid_at) : null,
      created_at: toIsoString(row.created_at),
      updated_at: toIsoString(row.updated_at),
      items: itemsByOrder.get(row.id) ?? [],
      invoice: invoiceByOrder.get(row.id) ?? null,
    });
  }

  return orderIds.map((id) => orderById.get(id)).filter((o): o is OrderDto => Boolean(o));
}

async function fetchProductAndOptionStock(
  db: Pool | PoolClient,
  productIds: string[],
): Promise<{
  productsMap: Map<string, ProductStockRow>;
  optionsByProduct: Map<string, Map<string, OptionStockRow>>;
}> {
  if (productIds.length === 0) {
    return { productsMap: new Map(), optionsByProduct: new Map() };
  }

  const productsRes = await db.query<ProductStockRow>(
    `SELECT p.id, p.category_id, p.name, c.name AS category_name, p.price_idr,
            (p.is_available AND c.is_active) AS is_available
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.id = ANY($1::uuid[])
       AND p.archived_at IS NULL`,
    [productIds],
  );
  const optionsRes = await db.query<OptionStockRow>(
    `SELECT o.id AS option_id, g.product_id, g.id AS group_id, g.name AS group_name,
            g.selection_type, o.name AS option_name, o.price_delta_idr, o.is_available
     FROM product_options o
     JOIN product_option_groups g ON g.id = o.group_id
     WHERE g.product_id = ANY($1::uuid[])
     ORDER BY g.display_order ASC, o.display_order ASC`,
    [productIds],
  );

  const productsMap = new Map<string, ProductStockRow>();
  for (const row of productsRes.rows) {
    productsMap.set(row.id, row);
  }

  const optionsByProduct = new Map<string, Map<string, OptionStockRow>>();
  for (const row of optionsRes.rows) {
    let prodMap = optionsByProduct.get(row.product_id);
    if (!prodMap) {
      prodMap = new Map<string, OptionStockRow>();
      optionsByProduct.set(row.product_id, prodMap);
    }
    prodMap.set(row.option_id, row);
  }

  return { productsMap, optionsByProduct };
}

function collectUnavailableItems(
  items: ReadonlyArray<{ product_id: string; option_ids?: string[] }>,
  productsMap: Map<string, ProductStockRow>,
  optionsByProduct: Map<string, Map<string, OptionStockRow>>,
): UnavailableItem[] {
  const unavailable: UnavailableItem[] = [];

  for (const item of items) {
    const product = productsMap.get(item.product_id);
    if (!product || !product.is_available) {
      unavailable.push({
        product_id: item.product_id,
        product_name: product?.name ?? 'Unknown product',
        reason: 'Out of Stock',
      });
      continue;
    }

    if (item.option_ids?.length) {
      const prodOptions = optionsByProduct.get(product.id);
      for (const optId of item.option_ids) {
        const option = prodOptions?.get(optId);
        if (!option || !option.is_available) {
          unavailable.push({
            product_id: product.id,
            product_name: product.name,
            reason: option ? `${option.option_name} is unavailable` : 'Selected option unavailable',
          });
          break;
        }
      }
    }
  }

  return unavailable;
}

export async function validateCartStock(
  pool: Pool,
  rawBody: unknown,
): Promise<StockValidationResponse> {
  const parsed = stockValidationRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(400, 'INVALID_PAYLOAD', 'Invalid cart items payload.', {
      issues: parsed.error.issues,
    });
  }

  const productIds = Array.from(new Set(parsed.data.items.map((item) => item.product_id)));
  const { productsMap, optionsByProduct } = await fetchProductAndOptionStock(pool, productIds);
  const unavailable = collectUnavailableItems(parsed.data.items, productsMap, optionsByProduct);

  if (unavailable.length > 0) {
    throw new AppError(
      409,
      'ITEM_SOLD_OUT',
      'Some items in your cart are currently out of stock.',
      { unavailable_items: unavailable },
    );
  }

  return { valid: true, unavailable_items: [] };
}

export interface ResolvedOrderLine {
  product_id: string;
  category_id: string;
  category_name_snapshot: string;
  product_name_snapshot: string;
  unit_base_price_idr: number;
  options_snapshot_json: OrderItemOptionSnapshot[];
  unit_total_idr: number;
  quantity: number;
  line_subtotal_idr: number;
  optional_request: string | null;
}

export async function resolveAndValidateOrderItems(
  client: PoolClient,
  itemInputs: OrderItemInput[],
): Promise<{ lines: ResolvedOrderLine[]; subtotalIdr: number }> {
  const productIds = Array.from(new Set(itemInputs.map((item) => item.product_id)));
  const { productsMap, optionsByProduct } = await fetchProductAndOptionStock(client, productIds);

  const unavailable = collectUnavailableItems(itemInputs, productsMap, optionsByProduct);
  if (unavailable.length > 0) {
    throw new AppError(
      409,
      'ITEM_SOLD_OUT',
      'One or more items in your order are currently out of stock.',
      { unavailable_items: unavailable },
    );
  }

  const lines: ResolvedOrderLine[] = [];
  let subtotalIdr = 0;

  for (const input of itemInputs) {
    const product = productsMap.get(input.product_id)!;
    const prodOptions = optionsByProduct.get(product.id) ?? new Map<string, OptionStockRow>();
    const uniqueOptionIds = Array.from(new Set(input.option_ids));

    const singleGroupSeen = new Set<string>();
    const optionsSnapshot: OrderItemOptionSnapshot[] = [];
    let optionDeltaSum = 0;

    for (const optId of uniqueOptionIds) {
      const option = prodOptions.get(optId);
      if (!option) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid option selected for product.');
      }
      if (option.selection_type === 'SINGLE') {
        if (singleGroupSeen.has(option.group_id)) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            `Only one option may be selected for ${option.group_name}.`,
          );
        }
        singleGroupSeen.add(option.group_id);
      }
      optionsSnapshot.push({
        group_name: option.group_name,
        option_id: option.option_id,
        option_name: option.option_name,
        price_delta_idr: option.price_delta_idr,
      });
      optionDeltaSum += option.price_delta_idr;
    }

    const unitTotalIdr = product.price_idr + optionDeltaSum;
    const lineSubtotalIdr = unitTotalIdr * input.quantity;
    subtotalIdr += lineSubtotalIdr;

    lines.push({
      product_id: product.id,
      category_id: product.category_id,
      category_name_snapshot: product.category_name,
      product_name_snapshot: product.name,
      unit_base_price_idr: product.price_idr,
      options_snapshot_json: optionsSnapshot,
      unit_total_idr: unitTotalIdr,
      quantity: input.quantity,
      line_subtotal_idr: lineSubtotalIdr,
      optional_request: input.optional_request?.trim() || null,
    });
  }

  return { lines, subtotalIdr };
}

const UNPAID_ACTOR_LOCK_TTL_MS = 10_000;
const UNPAID_ACTOR_LOCK_WAIT_MS = 5_000;
const UNPAID_ACTOR_LOCK_RETRY_MS = 20;

const RELEASE_ACTOR_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0
`;

async function withActorOrderLocks<T>(
  redis: Redis,
  clientIp: string,
  guestSessionId: string | null,
  fn: () => Promise<T>,
): Promise<T> {
  const keys = [`lock:unpaid-actor:ip:${clientIp}`];
  if (guestSessionId) {
    keys.push(`lock:unpaid-actor:session:${guestSessionId}`);
  }
  keys.sort();

  const token = crypto.randomUUID();
  const acquired: string[] = [];
  const deadline = Date.now() + UNPAID_ACTOR_LOCK_WAIT_MS;

  try {
    for (const key of keys) {
      let locked = false;
      while (Date.now() < deadline) {
        const res = await redis.set(key, token, 'PX', UNPAID_ACTOR_LOCK_TTL_MS, 'NX');
        if (res === 'OK') {
          acquired.push(key);
          locked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, UNPAID_ACTOR_LOCK_RETRY_MS));
      }
      if (!locked) {
        throw new AppError(
          429,
          'TOO_MANY_ACTIVE_UNPAID_ORDERS',
          'Too many concurrent order requests. Please try again in a moment.',
        );
      }
    }

    return await fn();
  } finally {
    await Promise.all(
      acquired.map((key) =>
        redis.eval(RELEASE_ACTOR_LOCK_LUA, 1, key, token).catch(() => 0),
      ),
    );
  }
}

async function enforceActiveUnpaidOrderCap(
  pool: Pool,
  redis: Redis,
  clientIp: string,
  guestSessionId: string | null,
): Promise<void> {
  if (guestSessionId) {
    const sessionCountRes = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM orders
       WHERE source = 'CUSTOMER_QR'
         AND order_status = 'WAITING_PAYMENT'
         AND expires_at > NOW()
         AND guest_session_id = $1`,
      [guestSessionId],
    );
    if ((sessionCountRes.rows[0]?.cnt ?? 0) >= MAX_ACTIVE_UNPAID_PER_ACTOR) {
      throw new AppError(
        429,
        'TOO_MANY_ACTIVE_UNPAID_ORDERS',
        'Maximum of 2 active unpaid orders reached. Please settle an existing order first.',
      );
    }
  }

  const ipSetKey = `ratelimit:unpaid-ip:${clientIp}`;
  const trackedIds = await redis.smembers(ipSetKey);
  if (trackedIds.length > 0) {
    const activeRes = await pool.query<{ id: string }>(
      `SELECT id
       FROM orders
       WHERE id = ANY($1::uuid[])
         AND order_status = 'WAITING_PAYMENT'
         AND expires_at > NOW()`,
      [trackedIds],
    );
    const activeSet = new Set(activeRes.rows.map((r) => r.id));
    const staleIds = trackedIds.filter((id) => !activeSet.has(id));
    if (staleIds.length > 0) {
      await redis.srem(ipSetKey, ...staleIds);
    }
    if (activeSet.size >= MAX_ACTIVE_UNPAID_PER_ACTOR) {
      throw new AppError(
        429,
        'TOO_MANY_ACTIVE_UNPAID_ORDERS',
        'Maximum of 2 active unpaid orders reached. Please settle an existing order first.',
      );
    }
  }
}

async function allocateQrisUniquePaymentCode(
  client: PoolClient,
  qrisWibDate: string,
  rejectedCodes: Set<number>,
): Promise<number> {
  const usedRes = await client.query<{ unique_payment_code_idr: number }>(
    `SELECT unique_payment_code_idr
     FROM orders
     WHERE qris_wib_date = $1::date
       AND payment_method = 'QR'
       AND unique_payment_code_idr > 0
       AND order_status <> 'CANCELLED'`,
    [qrisWibDate],
  );
  const usedSet = new Set<number>(usedRes.rows.map((r) => r.unique_payment_code_idr));
  for (const rejected of rejectedCodes) {
    usedSet.add(rejected);
  }

  const available: number[] = [];
  for (let code = QRIS_UNIQUE_CODE_MIN; code <= QRIS_UNIQUE_CODE_MAX; code += 1) {
    if (!usedSet.has(code)) {
      available.push(code);
    }
  }

  if (available.length === 0) {
    throw new AppError(
      409,
      'QRIS_UNIQUE_CODE_EXHAUSTED',
      'All daily QRIS unique payment codes (001–199) are currently in use. Please choose Cash or try again shortly.',
    );
  }

  return available[crypto.randomInt(0, available.length)]!;
}

export function computeOrderIdempotencyHash(
  actorScope: string,
  payload: CreateOrderRequest,
): string {
  const canonical = {
    actor_scope: actorScope,
    table_code: payload.table_code,
    customer_name: payload.customer_name,
    payment_method: payload.payment_method,
    coupon_code: payload.coupon_code ?? null,
    items: payload.items.map((item) => ({
      product_id: item.product_id,
      option_ids: [...item.option_ids].sort(),
      quantity: item.quantity,
      optional_request: item.optional_request ?? null,
    })),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export async function findIdempotentOrderReplay(
  pool: Pool,
  idempotencyKey: string,
  payloadHash: string,
): Promise<OrderDto | null> {
  const existingRes = await pool.query<{ id: string; idempotency_payload_hash: string | null }>(
    `SELECT id, idempotency_payload_hash FROM orders WHERE idempotency_key = $1`,
    [idempotencyKey],
  );
  const existingRow = existingRes.rows[0];
  if (!existingRow) {
    return null;
  }
  if (
    existingRow.idempotency_payload_hash !== null &&
    existingRow.idempotency_payload_hash !== payloadHash
  ) {
    throw new AppError(
      409,
      API_ERROR_CODES.IDEMPOTENCY_KEY_REUSED,
      'Idempotency-Key was already used with a different request payload.',
    );
  }
  const [existingOrder] = await loadOrdersByIds(pool, [existingRow.id]);
  return existingOrder ?? null;
}

export async function insertOrderWithUniqueCode(
  client: PoolClient,
  params: {
    orderId: string;
    source: 'CUSTOMER_QR' | 'CASHIER_WALK_IN';
    tableCode: string;
    customerName: string;
    paymentMethod: 'QR' | 'CASH';
    couponId: string | null;
    couponCodeSnapshot: string | null;
    subtotalIdr: number;
    discountIdr: number;
    serviceChargeIdr: number;
    idempotencyKey: string | null;
    idempotencyPayloadHash: string | null;
    guestSessionId: string | null;
    createdAt: Date;
    expiresAt: Date;
  },
): Promise<{ orderCode: string; totals: OrderTotalsBreakdown; qrisWibDate: string | null }> {
  const qrisWibDate = params.paymentMethod === 'QR' ? formatWibIsoDate(params.createdAt) : null;
  const rejectedQrisCodes = new Set<number>();

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const orderCode = generateOrderCode();
    const uniquePaymentCodeIdr =
      params.paymentMethod === 'QR' && qrisWibDate
        ? await allocateQrisUniquePaymentCode(client, qrisWibDate, rejectedQrisCodes)
        : 0;
    const totals = calculateOrderTotals(
      params.subtotalIdr,
      params.discountIdr,
      params.paymentMethod,
      false,
      params.serviceChargeIdr,
      uniquePaymentCodeIdr,
    );

    await client.query('SAVEPOINT sp_order_code');
    try {
      await client.query(
        `INSERT INTO orders (
           id, slip_code, receipt_lookup_code, source, table_code, customer_name,
           order_status, payment_status, payment_method, coupon_id, coupon_code_snapshot,
           subtotal_idr, discount_idr, service_charge_idr, taxable_idr, tax_idr, pre_rounding_total_idr,
           rounding_adjustment_idr, unique_payment_code_idr, qris_wib_date, final_total_idr,
           idempotency_key, idempotency_payload_hash, guest_session_id, expires_at, created_at, updated_at
         ) VALUES (
           $1, $2, $2, $3, $4, $5,
           'WAITING_PAYMENT', 'UNPAID', $6, $7, $8,
           $9, $10, $11, $12, $13, $14,
           $15, $16, $17::date, $18,
           $19, $20, $21, $22, $23, $23
         )`,
        [
          params.orderId,
          orderCode,
          params.source,
          params.tableCode,
          params.customerName,
          params.paymentMethod,
          params.couponId,
          params.couponCodeSnapshot,
          totals.subtotal_idr,
          totals.discount_idr,
          totals.service_charge_idr,
          totals.taxable_idr,
          totals.tax_idr,
          totals.pre_rounding_total_idr,
          totals.rounding_adjustment_idr,
          totals.unique_payment_code_idr,
          qrisWibDate,
          totals.final_total_idr,
          params.idempotencyKey,
          params.idempotencyPayloadHash,
          params.guestSessionId,
          params.expiresAt,
          params.createdAt,
        ],
      );
      await client.query('RELEASE SAVEPOINT sp_order_code');
      return { orderCode, totals, qrisWibDate };
    } catch (err) {
      await client.query('ROLLBACK TO SAVEPOINT sp_order_code');
      const pgErr = err as { code?: string; constraint?: string };
      if (pgErr.code === '23505') {
        if (pgErr.constraint?.includes('qris_daily_unique_code') && uniquePaymentCodeIdr > 0) {
          rejectedQrisCodes.add(uniquePaymentCodeIdr);
          continue;
        }
        if (pgErr.constraint?.includes('slip_code') || pgErr.constraint?.includes('receipt_lookup')) {
          continue;
        }
      }
      throw err;
    }
  }
  throw new AppError(500, 'ORDER_CODE_GENERATION_FAILED', 'Unable to allocate unique order code.');
}

export async function createCustomerOrder(
  pool: Pool,
  redis: Redis,
  rawBody: unknown,
  opts: {
    idempotencyKey?: string | null;
    guestSessionId?: string | null;
    clientIp: string;
  },
): Promise<{ order: OrderDto; isIdempotentReplay: boolean }> {
  let validatedIdempotencyKey: string | null = null;
  if (opts.idempotencyKey !== undefined && opts.idempotencyKey !== null && opts.idempotencyKey.trim() !== '') {
    const parsedKey = uuidSchema.safeParse(opts.idempotencyKey.trim());
    if (!parsedKey.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Idempotency-Key header must be a valid UUID.');
    }
    validatedIdempotencyKey = parsedKey.data;
  }

  const payload = createOrderRequestSchema.parse(rawBody);
  const validGuestSessionId =
    opts.guestSessionId && uuidSchema.safeParse(opts.guestSessionId).success
      ? opts.guestSessionId
      : null;
  const idempotencyPayloadHash = validatedIdempotencyKey
    ? computeOrderIdempotencyHash(`guest:${validGuestSessionId ?? 'anonymous'}`, payload)
    : null;

  if (validatedIdempotencyKey && idempotencyPayloadHash) {
    const existingOrder = await findIdempotentOrderReplay(
      pool,
      validatedIdempotencyKey,
      idempotencyPayloadHash,
    );
    if (existingOrder) {
      return { order: existingOrder, isIdempotentReplay: true };
    }
  }

  let createdOrder: OrderDto;
  let idempotentReplayOrder: OrderDto | null = null;

  await withActorOrderLocks(redis, opts.clientIp, validGuestSessionId, async () => {
    await enforceActiveUnpaidOrderCap(pool, redis, opts.clientIp, validGuestSessionId);

    try {
      createdOrder = await withTransaction(pool, async (client) => {
        const tableRes = await client.query<{ table_code: string }>(
          `SELECT table_code
           FROM cafe_tables
           WHERE table_code = $1
             AND is_active = TRUE
             AND table_code NOT IN ('COUNTER', 'TAKE_AWAY')`,
          [payload.table_code],
        );
        if (tableRes.rowCount === 0) {
          throw new AppError(400, 'INVALID_TABLE_CODE', 'Selected table is invalid or inactive.');
        }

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
          source: 'CUSTOMER_QR',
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
          guestSessionId: validGuestSessionId,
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
           ) VALUES ($1, 'GUEST', NULL, 'Guest Customer', NULL, 'ORDER_CREATED', NULL, $2::jsonb, $3::jsonb)`,
          [
            orderId,
            JSON.stringify({
              order_code: orderCode,
              order_status: 'WAITING_PAYMENT',
              items_count: lines.length,
              final_total_idr: totals.final_total_idr,
            }),
            JSON.stringify({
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
          idempotentReplayOrder = existingOrder;
          return;
        }
      }
      throw err;
    }

    const ipSetKey = `ratelimit:unpaid-ip:${opts.clientIp}`;
    await redis.sadd(ipSetKey, createdOrder!.id);
    await redis.expire(ipSetKey, Math.ceil(UNPAID_ORDER_EXPIRY_MS / 1000));
  });

  if (idempotentReplayOrder) {
    return { order: idempotentReplayOrder, isIdempotentReplay: true };
  }

  await publishOrderEvent(redis, {
    type: 'ORDER_CREATED',
    order_id: createdOrder!.id,
    timestamp: new Date().toISOString(),
  });

  return { order: createdOrder!, isIdempotentReplay: false };
}

export async function lookupOrderByCode(
  pool: Pool,
  redis: Redis,
  rawReceiptCode: string,
  clientIp: string,
  logger?: Pick<FastifyBaseLogger, 'warn'>,
): Promise<OrderDto> {
  const failKey = `ratelimit:lookup-fail:${clientIp}`;
  const currentFails = Number((await redis.get(failKey)) ?? '0');
  if (currentFails >= MAX_LOOKUP_FAILURES) {
    throw new AppError(
      429,
      'RATE_LIMITED',
      'Too many invalid order lookups. Please wait 10 minutes before trying again.',
    );
  }

  const recordFailAndThrow = async (): Promise<never> => {
    orderLookupFailuresCounter.inc();
    const [nextCount, globalCount] = await Promise.all([
      redis.incr(failKey),
      redis.incr(GLOBAL_LOOKUP_FAIL_KEY),
    ]);
    await Promise.all([
      nextCount === 1 ? redis.expire(failKey, LOOKUP_FAIL_WINDOW_SECONDS) : Promise.resolve(),
      globalCount === 1
        ? redis.expire(GLOBAL_LOOKUP_FAIL_KEY, LOOKUP_FAIL_WINDOW_SECONDS)
        : Promise.resolve(),
    ]);
    if (globalCount >= GLOBAL_LOOKUP_FAIL_ALERT_THRESHOLD) {
      logger?.warn(
        {
          event: 'ORDER_LOOKUP_FAILURE_SPIKE',
          global_failures_10m: globalCount,
          threshold: GLOBAL_LOOKUP_FAIL_ALERT_THRESHOLD,
          client_ip: clientIp,
        },
        'Aggregate order lookup 404 failures exceeded 10-minute anomaly threshold.',
      );
    }
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Order ID not found');
  };

  const normalized = rawReceiptCode.trim().toUpperCase();
  if (!SGC_CODE_REGEX.test(normalized)) {
    return recordFailAndThrow();
  }

  const matchRes = await pool.query<{ id: string }>(
    `SELECT id
     FROM orders
     WHERE receipt_lookup_code = $1`,
    [normalized],
  );
  const orderId = matchRes.rows[0]?.id;
  if (!orderId) {
    return recordFailAndThrow();
  }

  const [order] = await loadOrdersByIds(pool, [orderId]);
  if (!order) {
    return recordFailAndThrow();
  }

  return order;
}
