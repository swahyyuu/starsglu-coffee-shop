import { http, HttpResponse } from 'msw';
import {
  createCouponRequestSchema,
  createOrderRequestSchema,
  createStaffRequestSchema,
  loginRequestSchema,
  SGC_CODE_REGEX,
  stockValidationRequestSchema,
  updateOrderItemsRequestSchema,
  updateOrderStatusRequestSchema,
  updateStaffStatusRequestSchema,
  verifyOtpRequestSchema,
  verifyPaymentRequestSchema,
  type DashboardRange,
  type OrderDto,
  type ProductDto,
  type SalesPeriod,
  type SseOrderEvent,
  type StaffRole,
  type StaffUserDto,
} from '@starsglu/contracts';
import {
  computeDashboardSummary,
  computeSalesSummary,
  createMockCoupon,
  createMockOrder,
  createMockStaffUser,
  getAuthenticatedStaff,
  getMockDb,
  MOCK_DEFAULT_OTP,
  resetMockDb,
  setAuthenticatedStaffId,
  toggleMockProductAvailability,
  transitionMockOrderStatus,
  updateMockUnpaidOrderItems,
  validateCartStock,
  verifyMockOrderPayment,
} from './db';

function jsonError(
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
) {
  return HttpResponse.json(
    {
      error: {
        code,
        message,
        ...(details ? { details } : {}),
      },
    },
    { status },
  );
}

function requireStaff(roles?: readonly StaffRole[]): { user: StaffUserDto } | { response: Response } {
  const user = getAuthenticatedStaff();
  if (!user) {
    return { response: jsonError(401, 'UNAUTHORIZED', 'Authentication required.') };
  }
  if (roles && !roles.includes(user.role)) {
    return {
      response: jsonError(403, 'FORBIDDEN', 'You do not have permission to access this resource.'),
    };
  }
  return { user };
}

const sseSubscribers = new Set<(event: SseOrderEvent) => void>();
const sseStreamDroppers = new Set<() => void>();

function broadcastSseEvent(event: SseOrderEvent) {
  for (const listener of sseSubscribers) {
    listener(event);
  }
}

function formatWibTodayFilter(orders: OrderDto[]): OrderDto[] {
  return orders.filter((order) => order.order_status !== 'CANCELLED' || order.updated_at);
}

export const handlers = [
  // === Mock Test Hooks ===
  http.post('/api/v1/__mock/reset', () => {
    resetMockDb();
    return HttpResponse.json({ reset: true });
  }),

  http.post('/api/v1/__mock/sse/drop', () => {
    for (const drop of Array.from(sseStreamDroppers)) {
      drop();
    }
    return HttpResponse.json({ dropped: true });
  }),

  http.post('/api/v1/__mock/products/:productId/availability', async ({ params, request }) => {
    const body = (await request.json().catch(() => ({}))) as { is_available?: boolean };
    const updated = toggleMockProductAvailability(
      String(params.productId),
      Boolean(body.is_available),
    );
    if (!updated) {
      return jsonError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }
    broadcastSseEvent({
      type: 'PRODUCT_AVAILABILITY_CHANGED',
      product_id: updated.id,
      timestamp: new Date().toISOString(),
    });
    return HttpResponse.json(updated);
  }),

  // === Public Customer Endpoints ===
  http.get('/api/v1/menu', ({ request }) => {
    const db = getMockDb();
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const category = (url.searchParams.get('category') ?? '').trim();
    const inStock = url.searchParams.get('inStock') === 'true';
    const tag = (url.searchParams.get('tag') ?? '').trim().toLowerCase();
    const sort = url.searchParams.get('sort') ?? 'recommended';

    let products = db.products.filter((p) => p.archived_at === null);

    if (q) {
      products = products.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          (p.category_name ?? '').toLowerCase().includes(q),
      );
    }

    if (category && category.toLowerCase() !== 'all') {
      products = products.filter(
        (p) =>
          p.category_id === category ||
          (p.category_name ?? '').toLowerCase() === category.toLowerCase(),
      );
    }

    if (inStock) {
      products = products.filter((p) => p.is_available);
    }

    if (tag) {
      products = products.filter((p) =>
        p.option_groups.some((g) => g.options.some((o) => o.name.toLowerCase() === tag)),
      );
    }

    if (sort === 'price_asc') {
      products = [...products].sort((a, b) => a.price_idr - b.price_idr);
    } else if (sort === 'price_desc') {
      products = [...products].sort((a, b) => b.price_idr - a.price_idr);
    }

    return HttpResponse.json({
      categories: db.categories.filter((c) => c.is_active),
      products,
      tables: db.tables.filter((t) => t.is_active && t.table_code !== 'COUNTER'),
    });
  }),

  http.get('/api/v1/coupons/active', () => {
    const db = getMockDb();
    const now = Date.now();
    const active = db.coupons.filter(
      (c) =>
        c.is_active &&
        Date.parse(c.starts_at) <= now &&
        Date.parse(c.expires_at) >= now &&
        (c.max_uses === null || c.used_count < c.max_uses),
    );
    return HttpResponse.json(active);
  }),

  http.post('/api/v1/cart/validate-stock', async ({ request }) => {
    const body = await request.json().catch(() => null);
    const parsed = stockValidationRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'INVALID_PAYLOAD', 'Invalid cart items payload');
    }

    const unavailable = validateCartStock(parsed.data.items);
    if (unavailable.length > 0) {
      return jsonError(
        409,
        'ITEM_SOLD_OUT',
        'Some items in your cart are currently out of stock.',
        { unavailable_items: unavailable },
      );
    }

    return HttpResponse.json({ valid: true, unavailable_items: [] });
  }),

  http.post('/api/v1/orders', async ({ request }) => {
    const body = await request.json().catch(() => null);
    const parsed = createOrderRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid order submission', {
        issues: parsed.error.issues,
      });
    }

    const idempotencyKey = request.headers.get('Idempotency-Key');
    const result = createMockOrder(parsed.data, 'CUSTOMER_QR', idempotencyKey);
    if (!result.ok) {
      return jsonError(result.status, result.code, result.message, result.details);
    }

    broadcastSseEvent({
      type: 'ORDER_CREATED',
      order_id: result.order.id,
      timestamp: new Date().toISOString(),
    });

    return HttpResponse.json(result.order, { status: 201 });
  }),

  http.get('/api/v1/orders/lookup/:receiptCode', ({ params }) => {
    const db = getMockDb();
    if (db.failedLookupCount >= 15) {
      return jsonError(
        429,
        'RATE_LIMITED',
        'Too many invalid order lookups. Please wait 10 minutes before trying again.',
      );
    }

    const code = String(params.receiptCode ?? '')
      .trim()
      .toUpperCase();
    if (!SGC_CODE_REGEX.test(code)) {
      db.failedLookupCount += 1;
      return jsonError(404, 'ORDER_NOT_FOUND', 'Order ID not found');
    }

    const match = db.orders.find(
      (o) =>
        o.receipt_lookup_code === code &&
        o.payment_status === 'PAID' &&
        ['PAID', 'IN_PROGRESS', 'READY', 'COMPLETED'].includes(o.order_status),
    );

    if (!match) {
      db.failedLookupCount += 1;
      return jsonError(404, 'ORDER_NOT_FOUND', 'Order ID not found');
    }

    return HttpResponse.json(match);
  }),

  // === Auth Endpoints ===
  http.post('/api/v1/auth/login', async ({ request }) => {
    const db = getMockDb();
    const body = await request.json().catch(() => null);
    const parsed = loginRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'VALIDATION_ERROR', 'Username and password are required.');
    }

    const identifier = parsed.data.username.trim().toLowerCase();
    const user = db.staffUsers.find(
      (u) => u.username.toLowerCase() === identifier || u.email.toLowerCase() === identifier,
    );

    if (!user || db.staffPasswords[user.id] !== parsed.data.password) {
      return jsonError(401, 'INVALID_CREDENTIALS', 'Invalid username or password.');
    }

    if (user.status === 'PENDING_EMAIL_VERIFICATION') {
      return jsonError(
        403,
        'EMAIL_NOT_VERIFIED',
        'Email OTP verification is pending for this account.',
      );
    }

    if (user.status === 'DEACTIVATED') {
      return jsonError(403, 'ACCOUNT_DEACTIVATED', 'This staff account has been deactivated.');
    }

    setAuthenticatedStaffId(user.id);
    return HttpResponse.json(user);
  }),

  http.post('/api/v1/auth/logout', () => {
    setAuthenticatedStaffId(null);
    return HttpResponse.json({ ok: true });
  }),

  http.get('/api/v1/auth/me', () => {
    const auth = requireStaff();
    if ('response' in auth) return auth.response;
    return HttpResponse.json(auth.user);
  }),

  // === Cashier POS Endpoints ===
  http.get('/api/v1/cashier/orders', () => {
    const auth = requireStaff(['CASHIER', 'ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    return HttpResponse.json(formatWibTodayFilter(db.orders));
  }),

  http.get('/api/v1/cashier/orders/stream', () => {
    const auth = requireStaff(['CASHIER', 'ADMIN']);
    if ('response' in auth) return auth.response;

    const encoder = new TextEncoder();
    let cleanup: (() => void) | null = null;

    const stream = new ReadableStream({
      start(controller) {
        const listener = (event: SseOrderEvent) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        };
        const dropStream = () => {
          cleanup?.();
          try {
            controller.error(new Error('Simulated SSE disconnect'));
          } catch {
            // Already closed
          }
        };
        sseSubscribers.add(listener);
        sseStreamDroppers.add(dropStream);
        controller.enqueue(encoder.encode('retry: 600\n\n: connected\n\n'));
        const heartbeat = window.setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': heartbeat\n\n'));
          } catch {
            // Stream closed
          }
        }, 15_000);
        cleanup = () => {
          sseSubscribers.delete(listener);
          sseStreamDroppers.delete(dropStream);
          window.clearInterval(heartbeat);
        };
      },
      cancel() {
        cleanup?.();
      },
    });

    return new HttpResponse(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      },
    });
  }),

  http.post('/api/v1/cashier/orders/walk-in', async ({ request }) => {
    const auth = requireStaff(['CASHIER', 'ADMIN']);
    if ('response' in auth) return auth.response;

    const body = await request.json().catch(() => null);
    const parsed = createOrderRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid walk-in order payload');
    }

    const result = createMockOrder(parsed.data, 'CASHIER_WALK_IN');
    if (!result.ok) {
      return jsonError(result.status, result.code, result.message, result.details);
    }

    broadcastSseEvent({
      type: 'ORDER_CREATED',
      order_id: result.order.id,
      timestamp: new Date().toISOString(),
    });
    return HttpResponse.json(result.order, { status: 201 });
  }),

  http.put('/api/v1/cashier/orders/:orderId/items', async ({ params, request }) => {
    const auth = requireStaff(['CASHIER', 'ADMIN']);
    if ('response' in auth) return auth.response;

    const body = await request.json().catch(() => null);
    const parsed = updateOrderItemsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'EMPTY_ORDER_ITEMS', 'Order must contain at least one valid item.');
    }

    const result = updateMockUnpaidOrderItems(String(params.orderId), parsed.data, auth.user);
    if (!result.ok) {
      return jsonError(result.status, result.code, result.message);
    }

    broadcastSseEvent({
      type: 'ORDER_UPDATED',
      order_id: result.order.id,
      timestamp: new Date().toISOString(),
    });
    return HttpResponse.json(result.order);
  }),

  http.post('/api/v1/cashier/orders/:orderId/verify-payment', async ({ params, request }) => {
    const auth = requireStaff(['CASHIER', 'ADMIN']);
    if ('response' in auth) return auth.response;

    const body = await request.json().catch(() => null);
    const parsed = verifyPaymentRequestSchema.safeParse(body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return jsonError(
        400,
        'PAYMENT_VALIDATION_ERROR',
        firstIssue?.message ?? 'Invalid payment verification payload.',
      );
    }

    const result = verifyMockOrderPayment(String(params.orderId), parsed.data, auth.user);
    if (!result.ok) {
      return jsonError(result.status, result.code, result.message);
    }

    broadcastSseEvent({
      type: 'ORDER_PAID',
      order_id: result.data.order.id,
      timestamp: new Date().toISOString(),
    });
    return HttpResponse.json(result.data);
  }),

  http.patch('/api/v1/cashier/orders/:orderId/status', async ({ params, request }) => {
    const auth = requireStaff(['CASHIER', 'ADMIN']);
    if ('response' in auth) return auth.response;

    const body = await request.json().catch(() => null);
    const parsed = updateOrderStatusRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid order status update.');
    }

    const result = transitionMockOrderStatus(String(params.orderId), parsed.data, auth.user);
    if (!result.ok) {
      return jsonError(result.status, result.code, result.message);
    }

    broadcastSseEvent({
      type:
        parsed.data.order_status === 'CANCELLED' ? 'ORDER_CANCELLED' : 'ORDER_STATUS_CHANGED',
      order_id: result.order.id,
      timestamp: new Date().toISOString(),
    });
    return HttpResponse.json(result.order);
  }),

  http.patch('/api/v1/cashier/products/:productId/availability', async ({ params, request }) => {
    const auth = requireStaff(['CASHIER', 'ADMIN']);
    if ('response' in auth) return auth.response;

    const body = (await request.json().catch(() => ({}))) as { is_available?: boolean };
    const updated = toggleMockProductAvailability(
      String(params.productId),
      Boolean(body.is_available),
      auth.user,
    );
    if (!updated) {
      return jsonError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }

    broadcastSseEvent({
      type: 'PRODUCT_AVAILABILITY_CHANGED',
      product_id: updated.id,
      timestamp: new Date().toISOString(),
    });
    return HttpResponse.json(updated);
  }),

  // === Admin Back-Office Endpoints (Strictly ADMIN Role) ===
  http.get('/api/v1/admin/dashboard', ({ request }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const url = new URL(request.url);
    const range = (url.searchParams.get('range') ?? '30d') as DashboardRange;
    return HttpResponse.json(computeDashboardSummary(range));
  }),

  http.get('/api/v1/admin/products', () => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    return HttpResponse.json({
      categories: db.categories,
      products: db.products.filter((p) => p.archived_at === null),
    });
  }),

  http.post('/api/v1/admin/products', async ({ request }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const body = (await request.json().catch(() => ({}))) as Partial<ProductDto>;

    if (!body.name || !body.category_id || typeof body.price_idr !== 'number' || body.price_idr < 1000) {
      return jsonError(400, 'INVALID_PRODUCT', 'Product name, category, and price >= Rp 1.000 are required.');
    }
    const category = db.categories.find((c) => c.id === body.category_id);
    const product: ProductDto = {
      id: crypto.randomUUID(),
      category_id: body.category_id,
      category_name: category?.name ?? 'Coffee',
      name: body.name.trim(),
      description: body.description?.trim() ?? '',
      price_idr: body.price_idr,
      image_key: body.image_key ?? null,
      image_url: body.image_url ?? null,
      is_available: body.is_available ?? true,
      archived_at: null,
      option_groups: body.option_groups ?? [],
    };
    db.products.unshift(product);
    db.productAuditLogs.unshift({
      id: crypto.randomUUID(),
      product_id: product.id,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_role: auth.user.role,
      action: 'PRODUCT_CREATED',
      before_snapshot_json: null,
      after_snapshot_json: { name: product.name, price_idr: product.price_idr },
      created_at: new Date().toISOString(),
    });
    return HttpResponse.json(product, { status: 201 });
  }),

  http.put('/api/v1/admin/products/:id', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const product = db.products.find((p) => p.id === String(params.id) && p.archived_at === null);
    if (!product) return jsonError(404, 'PRODUCT_NOT_FOUND', 'Product not found');

    const body = (await request.json().catch(() => ({}))) as Partial<ProductDto>;
    const before = {
      name: product.name,
      price_idr: product.price_idr,
      is_available: product.is_available,
    };

    if (body.name !== undefined) product.name = body.name.trim();
    if (body.description !== undefined) product.description = body.description.trim();
    if (typeof body.price_idr === 'number') product.price_idr = body.price_idr;
    if (typeof body.is_available === 'boolean') product.is_available = body.is_available;
    if (body.category_id !== undefined) {
      product.category_id = body.category_id;
      product.category_name =
        db.categories.find((c) => c.id === body.category_id)?.name ?? product.category_name;
    }

    db.productAuditLogs.unshift({
      id: crypto.randomUUID(),
      product_id: product.id,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_role: auth.user.role,
      action: 'PRODUCT_UPDATED',
      before_snapshot_json: before,
      after_snapshot_json: {
        name: product.name,
        price_idr: product.price_idr,
        is_available: product.is_available,
      },
      created_at: new Date().toISOString(),
    });

    return HttpResponse.json(product);
  }),

  http.delete('/api/v1/admin/products/:id', ({ params }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const product = db.products.find((p) => p.id === String(params.id) && p.archived_at === null);
    if (!product) return jsonError(404, 'PRODUCT_NOT_FOUND', 'Product not found');

    product.archived_at = new Date().toISOString();
    db.productAuditLogs.unshift({
      id: crypto.randomUUID(),
      product_id: product.id,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_role: auth.user.role,
      action: 'PRODUCT_ARCHIVED',
      before_snapshot_json: { archived_at: null },
      after_snapshot_json: { archived_at: product.archived_at },
      created_at: new Date().toISOString(),
    });
    return HttpResponse.json({ archived: true });
  }),

  http.post('/api/v1/admin/products/:id/image', async ({ params }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const product = db.products.find((p) => p.id === String(params.id));
    if (!product) return jsonError(404, 'PRODUCT_NOT_FOUND', 'Product not found');

    const objectKey = `products/${crypto.randomUUID()}.webp`;
    product.image_key = objectKey;
    return HttpResponse.json({ image_key: objectKey, image_url: product.image_url });
  }),

  http.get('/api/v1/admin/products/:id/audit', ({ params }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    return HttpResponse.json(db.productAuditLogs.filter((l) => l.product_id === String(params.id)));
  }),

  http.get('/api/v1/admin/coupons', () => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    return HttpResponse.json(getMockDb().coupons);
  }),

  http.post('/api/v1/admin/coupons', async ({ request }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const body = await request.json().catch(() => null);
    const parsed = createCouponRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid coupon payload');
    }
    const created = createMockCoupon(parsed.data);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.patch('/api/v1/admin/coupons/:id', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const coupon = db.coupons.find((c) => c.id === String(params.id));
    if (!coupon) return jsonError(404, 'COUPON_NOT_FOUND', 'Coupon not found');
    const body = (await request.json().catch(() => ({}))) as { is_active?: boolean };
    if (typeof body.is_active === 'boolean') coupon.is_active = body.is_active;
    return HttpResponse.json(coupon);
  }),

  http.get('/api/v1/admin/orders', ({ request }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const status = url.searchParams.get('status') ?? '';
    const method = url.searchParams.get('payment_method') ?? '';

    let orders = [...db.orders];
    if (status) orders = orders.filter((o) => o.order_status === status);
    if (method) orders = orders.filter((o) => o.payment_method === method);
    if (q) {
      orders = orders.filter(
        (o) =>
          o.customer_name.toLowerCase().includes(q) ||
          o.slip_code.toLowerCase().includes(q) ||
          (o.receipt_lookup_code ?? '').toLowerCase().includes(q) ||
          (o.invoice?.invoice_number ?? '').toLowerCase().includes(q),
      );
    }
    return HttpResponse.json(orders);
  }),

  http.get('/api/v1/admin/orders/:id/audit', ({ params }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    return HttpResponse.json(db.orderAuditLogs.filter((l) => l.order_id === String(params.id)));
  }),

  http.get('/api/v1/admin/sales', ({ request }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const url = new URL(request.url);
    const period = (url.searchParams.get('period') ?? 'TODAY') as SalesPeriod;
    const paymentMethod = url.searchParams.get('payment_method');
    return HttpResponse.json(computeSalesSummary(period, paymentMethod));
  }),

  http.post('/api/v1/admin/sales/export-pdf', async ({ request }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const body = (await request.json().catch(() => ({}))) as {
      period?: SalesPeriod;
      payment_method?: string;
    };
    const period: SalesPeriod = body.period ?? 'TODAY';
    const summary = computeSalesSummary(period, body.payment_method);

    const log = {
      id: crypto.randomUUID(),
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      period,
      filter_snapshot_json: { payment_method: body.payment_method ?? 'ALL' },
      invoice_count: summary.invoice_count,
      total_revenue_idr: summary.total_revenue_idr,
      total_rounding_nominal_idr: summary.total_rounding_nominal_idr,
      exported_at: new Date().toISOString(),
    };
    db.salesExportLogs.unshift(log);

    const pdfStub = `%PDF-1.4\n% StarsGlu Cafe Sales Report (${period}) Total: ${summary.total_revenue_idr}\n%%EOF`;
    return new HttpResponse(pdfStub, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="starsglu-sales-${period.toLowerCase()}.pdf"`,
      },
    });
  }),

  http.get('/api/v1/admin/sales/export-history', () => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    return HttpResponse.json(getMockDb().salesExportLogs);
  }),

  http.get('/api/v1/admin/tables', () => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    return HttpResponse.json({
      tables: getMockDb().tables,
      universal_qr_target: `${window.location.origin}/menu`,
    });
  }),

  http.patch('/api/v1/admin/tables/:id', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const table = getMockDb().tables.find((t) => t.id === String(params.id));
    if (!table) return jsonError(404, 'TABLE_NOT_FOUND', 'Table not found');
    const body = (await request.json().catch(() => ({}))) as { is_active?: boolean };
    if (typeof body.is_active === 'boolean') table.is_active = body.is_active;
    return HttpResponse.json(table);
  }),

  http.get('/api/v1/admin/staff', () => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    return HttpResponse.json(getMockDb().staffUsers);
  }),

  http.post('/api/v1/admin/staff', async ({ request }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const body = await request.json().catch(() => null);
    const parsed = createStaffRequestSchema.safeParse(body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return jsonError(
        400,
        'VALIDATION_ERROR',
        firstIssue?.message ?? 'Invalid staff onboarding details.',
      );
    }

    const result = createMockStaffUser(parsed.data);
    if (!result.ok) {
      return jsonError(result.status, result.code, result.message);
    }
    return HttpResponse.json(result.staff, { status: 201 });
  }),

  http.post('/api/v1/admin/staff/:id/verify-otp', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const staff = db.staffUsers.find((u) => u.id === String(params.id));
    if (!staff) return jsonError(404, 'STAFF_NOT_FOUND', 'Staff user not found');

    const body = await request.json().catch(() => null);
    const parsed = verifyOtpRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'INVALID_OTP_FORMAT', 'OTP must be a 6-digit code.');
    }

    const otpRecord = db.staffOtps[staff.id] ?? {
      code: MOCK_DEFAULT_OTP,
      expiresAtMs: Date.now() + 600_000,
      attempts: 0,
      lastSentAtMs: Date.now(),
    };

    if (otpRecord.attempts >= 5) {
      return jsonError(429, 'OTP_MAX_ATTEMPTS', 'Maximum OTP attempts exceeded.');
    }
    if (Date.now() > otpRecord.expiresAtMs) {
      return jsonError(400, 'OTP_EXPIRED', 'OTP code has expired. Please resend.');
    }
    if (parsed.data.otp_code !== otpRecord.code) {
      otpRecord.attempts += 1;
      db.staffOtps[staff.id] = otpRecord;
      return jsonError(400, 'INVALID_OTP', 'Incorrect 6-digit verification code.');
    }

    staff.status = 'ACTIVE';
    staff.email_verified_at = new Date().toISOString();
    delete db.staffOtps[staff.id];
    return HttpResponse.json(staff);
  }),

  http.post('/api/v1/admin/staff/:id/resend-otp', ({ params }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const staff = db.staffUsers.find((u) => u.id === String(params.id));
    if (!staff) return jsonError(404, 'STAFF_NOT_FOUND', 'Staff user not found');

    db.staffOtps[staff.id] = {
      code: MOCK_DEFAULT_OTP,
      expiresAtMs: Date.now() + 600_000,
      attempts: 0,
      lastSentAtMs: Date.now(),
    };
    return HttpResponse.json({ sent: true, cooldown_seconds: 60 });
  }),

  http.patch('/api/v1/admin/staff/:id/status', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const targetId = String(params.id);
    if (targetId === auth.user.id) {
      return jsonError(
        409,
        'CANNOT_SELF_DEACTIVATE',
        'You cannot deactivate your own active Admin account.',
      );
    }

    const staff = db.staffUsers.find((u) => u.id === targetId);
    if (!staff) return jsonError(404, 'STAFF_NOT_FOUND', 'Staff user not found');

    const body = await request.json().catch(() => null);
    const parsed = updateStaffStatusRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid staff status.');
    }

    staff.status = parsed.data.status;
    return HttpResponse.json(staff);
  }),
];
