import { http, HttpResponse } from 'msw';
import {
  adminTotpConfirmRequestSchema,
  base32Encode,
  buildPerTableQrUrl,
  buildTotpOtpAuthUrl,
  createCouponRequestSchema,
  createOrderRequestSchema,
  createStaffRequestSchema,
  formatWibDateKey,
  generateQrSvgDataUrl,
  loginRequestSchema,
  matchesStaffAuditAction,
  normalizeBackupCode,
  OTP_CODE_REGEX,
  SGC_CODE_REGEX,
  TABLE_CODE_REGEX,
  stockValidationRequestSchema,
  textIncludes,
  TOTP_BACKUP_CODE_COUNT,
  TOTP_CHALLENGE_TTL_SECONDS,
  TOTP_MAX_FAILED_ATTEMPTS,
  totpLoginVerifyRequestSchema,
  updateOrderItemsRequestSchema,
  updateOrderStatusRequestSchema,
  updateStaffRequestSchema,
  updateStaffStatusRequestSchema,
  updateStoreSettingsRequestSchema,
  updateUniversalQrTargetRequestSchema,
  validateAndNormalizeQrTargetUrl,
  verifyOtpRequestSchema,
  verifyPaymentRequestSchema,
  verifyTotpCode,
  type DashboardRange,
  type OrderDto,
  type ProductDto,
  type QrisChargeDto,
  type SalesPeriod,
  type SseOrderEvent,
  type StaffAuditActionFilter,
  type StaffRole,
  type StaffUserDto,
} from '@starsglu/contracts';
import { resolvePublicAppOrigin } from '../shared/publicUrl';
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

/** Mirrors backend `buildProductSnapshot` so mock audit diffs read like live ones. */
function snapshotMockProduct(product: ProductDto): Record<string, unknown> {
  return {
    category_id: product.category_id,
    category_name: product.category_name,
    name: product.name,
    description: product.description,
    price_idr: product.price_idr,
    image_key: product.image_key,
    image_url: product.image_url,
    is_available: product.is_available,
    option_groups: JSON.parse(JSON.stringify(product.option_groups)) as unknown,
  };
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

function getMockIdleTimeoutSeconds(role: StaffRole): number {
  return role === 'CASHIER' ? 3_600 : 900;
}

function buildMockQrisCharge(order: OrderDto): QrisChargeDto {
  const totalPayable = order.total_payable_idr ?? order.final_total_idr;
  const uniqueCode = order.unique_payment_code_idr ?? 0;
  return {
    provider: 'STARSGLU_LOCAL_QRIS',
    qr_payload: `00020101021226340019ID.CO.STARSGLU.QRIS0110STARSGLU0152045814530336054${String(totalPayable).length.toString().padStart(2, '0')}${totalPayable}5802ID5913STARSGLU CAFE6007JAKARTA62140110${order.slip_code}6304MOCK`,
    expires_at: order.expires_at,
    provider_ref: `SGL-QR-${order.slip_code}-MOCK`,
    total_payable_idr: totalPayable,
    unique_payment_code_idr: uniqueCode,
  };
}

function formatWibTodayFilter(orders: OrderDto[]): OrderDto[] {
  const todayKey = formatWibDateKey(new Date());
  const scoped = orders.filter((order) => {
    if (
      order.order_status === 'WAITING_PAYMENT' ||
      order.order_status === 'PAID' ||
      order.order_status === 'IN_PROGRESS' ||
      order.order_status === 'READY'
    ) {
      return true;
    }
    if (order.order_status === 'COMPLETED') {
      return formatWibDateKey(new Date(order.updated_at)) === todayKey;
    }
    return false;
  });

  return scoped.sort((a, b) => {
    if (a.order_status === 'PAID' && b.order_status === 'PAID') {
      const aTime = Date.parse(a.paid_at ?? a.created_at);
      const bTime = Date.parse(b.paid_at ?? b.created_at);
      if (aTime !== bTime) return aTime - bTime;
      return Date.parse(a.created_at) - Date.parse(b.created_at);
    }
    return Date.parse(b.created_at) - Date.parse(a.created_at);
  });
}

function generateMockTotpSecret(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return base32Encode(bytes);
}

function filterAndPaginateAudit<T>(
  items: T[],
  getIsoTimestamp: (item: T) => string,
  url: URL,
  matchesFacets: (item: T) => boolean = () => true,
) {
  const dateMode = url.searchParams.get('date_mode') ?? 'ALL';
  const specificDate = (url.searchParams.get('specific_date') ?? '').trim();
  const dateFrom = (url.searchParams.get('date_from') ?? '').trim();
  const dateTo = (url.searchParams.get('date_to') ?? '').trim();
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(
    100,
    Math.max(1, Number.parseInt(url.searchParams.get('page_size') ?? '10', 10) || 10),
  );

  const toWibDate = (iso: string) => {
    const key = formatWibDateKey(new Date(iso));
    return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
  };

  let filtered = items.filter(matchesFacets);
  if (dateMode === 'SPECIFIC_DATE' && specificDate) {
    filtered = filtered.filter((item) => toWibDate(getIsoTimestamp(item)) === specificDate);
  } else if (dateMode === 'DATE_RANGE' && (dateFrom || dateTo)) {
    const from = dateFrom || dateTo;
    const to = dateTo || dateFrom;
    filtered = filtered.filter((item) => {
      const d = toWibDate(getIsoTimestamp(item));
      return d >= from && d <= to;
    });
  }

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const offset = (page - 1) * pageSize;

  return {
    items: filtered.slice(offset, offset + pageSize),
    page,
    page_size: pageSize,
    total,
    total_pages: totalPages,
  };
}

function generateMockBackupCodes(count: number = TOTP_BACKUP_CODE_COUNT): string[] {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    let raw = '';
    for (const b of bytes) {
      raw += alphabet[b % alphabet.length];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return codes;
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
      tables: db.tables.filter(
        (t) => t.is_active && t.table_code !== 'COUNTER' && t.table_code !== 'TAKE_AWAY',
      ),
      service_charge_idr: db.storeSettings.service_charge_idr,
    });
  }),

  http.get('/api/v1/settings/public', () => {
    return HttpResponse.json({
      service_charge_idr: getMockDb().storeSettings.service_charge_idr,
    });
  }),

  http.get('/api/v1/coupons/active', () => {
    const db = getMockDb();
    const now = Date.now();
    const active = db.coupons.filter(
      (c) =>
        c.is_active &&
        Date.parse(c.starts_at) <= now &&
        Date.parse(c.expires_at) >= now,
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

    const match = db.orders.find((o) => o.receipt_lookup_code === code);

    if (!match) {
      db.failedLookupCount += 1;
      return jsonError(404, 'ORDER_NOT_FOUND', 'Order ID not found');
    }

    return HttpResponse.json(match);
  }),

  // === Auth Endpoints (Two-Step RFC 6238 TOTP 2FA) ===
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

    // Opt-in 2FA: accounts with totp_enabled=false sign in directly
    if (!user.totp_enabled || !db.staffTotpSecrets[user.id]) {
      setAuthenticatedStaffId(user.id);
      return HttpResponse.json({
        status: 'AUTHENTICATED',
        user: {
          ...user,
          idle_timeout_seconds: getMockIdleTimeoutSeconds(user.role),
        },
      });
    }

    if ((db.totpFailedAttempts[user.id] ?? 0) >= TOTP_MAX_FAILED_ATTEMPTS) {
      return jsonError(
        429,
        'TOTP_LOCKED',
        'Too many failed 2FA attempts. Please wait 5 minutes before trying again.',
      );
    }

    const challengeToken = crypto.randomUUID();
    const expiresAtMs = Date.now() + TOTP_CHALLENGE_TTL_SECONDS * 1000;

    db.totpChallenges[challengeToken] = {
      userId: user.id,
      mode: 'VERIFY',
      expiresAtMs,
    };

    return HttpResponse.json({
      status: 'TOTP_REQUIRED',
      challenge_token: challengeToken,
      expires_in_seconds: TOTP_CHALLENGE_TTL_SECONDS,
      username: user.username,
      role: user.role,
    });
  }),

  http.post('/api/v1/auth/totp/verify', async ({ request }) => {
    const db = getMockDb();
    const body = await request.json().catch(() => null);
    const parsed = totpLoginVerifyRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Valid challenge_token and 2FA verification code are required.',
      );
    }

    const challenge = db.totpChallenges[parsed.data.challenge_token];
    if (!challenge || challenge.mode !== 'VERIFY' || Date.now() > challenge.expiresAtMs) {
      delete db.totpChallenges[parsed.data.challenge_token];
      return jsonError(
        401,
        'TOTP_CHALLENGE_EXPIRED',
        'Your 2FA verification challenge has expired. Please sign in again.',
      );
    }

    const user = db.staffUsers.find((u) => u.id === challenge.userId);
    if (!user || user.status !== 'ACTIVE') {
      delete db.totpChallenges[parsed.data.challenge_token];
      return jsonError(403, 'ACCOUNT_DEACTIVATED', 'This staff account is not active.');
    }

    const secret = db.staffTotpSecrets[user.id];
    if (!user.totp_enabled || !secret) {
      delete db.totpChallenges[parsed.data.challenge_token];
      return jsonError(
        401,
        'TOTP_CHALLENGE_EXPIRED',
        '2FA was reset for this account. Please sign in again.',
      );
    }

    const fails = db.totpFailedAttempts[user.id] ?? 0;
    if (fails >= TOTP_MAX_FAILED_ATTEMPTS) {
      return jsonError(
        429,
        'TOTP_LOCKED',
        'Too many failed 2FA attempts. Please wait 5 minutes before trying again.',
      );
    }

    if (!parsed.data.use_backup_code) {
      if (!OTP_CODE_REGEX.test(parsed.data.code.trim())) {
        return jsonError(
          400,
          'INVALID_TOTP_FORMAT',
          'Google Authenticator code must be 6 numeric digits.',
        );
      }
      if (!verifyTotpCode(secret, parsed.data.code)) {
        const nextFails = fails + 1;
        db.totpFailedAttempts[user.id] = nextFails;
        if (nextFails >= TOTP_MAX_FAILED_ATTEMPTS) {
          delete db.totpChallenges[parsed.data.challenge_token];
          return jsonError(
            429,
            'TOTP_LOCKED',
            'Too many failed 2FA attempts. Please wait 5 minutes before trying again.',
          );
        }
        return jsonError(400, 'INVALID_TOTP_CODE', 'Incorrect 6-digit Google Authenticator code.', {
          attempts_remaining: TOTP_MAX_FAILED_ATTEMPTS - nextFails,
        });
      }

      delete db.totpChallenges[parsed.data.challenge_token];
      delete db.totpFailedAttempts[user.id];
      db.staffAuditLogs.unshift({
        id: crypto.randomUUID(),
        staff_id: user.id,
        target_username: user.username,
        actor_user_id: user.id,
        actor_username: user.username,
        actor_full_name: user.full_name,
        actor_role: user.role,
        action: 'TOTP_VERIFIED',
        summary: `Verified Google Authenticator 2FA code during sign-in for @${user.username}.`,
        created_at: new Date().toISOString(),
      });
    } else {
      const normalized = normalizeBackupCode(parsed.data.code);
      const storedCodes = db.staffBackupCodes[user.id] ?? [];
      const matchIdx = storedCodes.indexOf(normalized);
      if (matchIdx === -1) {
        const nextFails = fails + 1;
        db.totpFailedAttempts[user.id] = nextFails;
        if (nextFails >= TOTP_MAX_FAILED_ATTEMPTS) {
          delete db.totpChallenges[parsed.data.challenge_token];
          return jsonError(
            429,
            'TOTP_LOCKED',
            'Too many failed 2FA attempts. Please wait 5 minutes before trying again.',
          );
        }
        return jsonError(
          400,
          'INVALID_BACKUP_CODE',
          'Invalid or already-used backup recovery code.',
          { attempts_remaining: TOTP_MAX_FAILED_ATTEMPTS - nextFails },
        );
      }

      storedCodes.splice(matchIdx, 1);
      db.staffBackupCodes[user.id] = storedCodes;
      delete db.totpChallenges[parsed.data.challenge_token];
      delete db.totpFailedAttempts[user.id];

      db.staffAuditLogs.unshift({
        id: crypto.randomUUID(),
        staff_id: user.id,
        target_username: user.username,
        actor_user_id: user.id,
        actor_username: user.username,
        actor_full_name: user.full_name,
        actor_role: user.role,
        action: 'TOTP_BACKUP_USED',
        summary: `Signed in using a single-use backup recovery code for @${user.username} (${storedCodes.length} remaining).`,
        created_at: new Date().toISOString(),
      });
    }

    setAuthenticatedStaffId(user.id);
    return HttpResponse.json({
      ...user,
      idle_timeout_seconds: getMockIdleTimeoutSeconds(user.role),
    });
  }),

  http.post('/api/v1/auth/logout', () => {
    setAuthenticatedStaffId(null);
    return HttpResponse.json({ ok: true });
  }),

  http.get('/api/v1/auth/me', () => {
    const auth = requireStaff();
    if ('response' in auth) return auth.response;
    return HttpResponse.json({
      ...auth.user,
      idle_timeout_seconds: getMockIdleTimeoutSeconds(auth.user.role),
    });
  }),

  // === Cashier POS Endpoints ===
  http.get('/api/v1/cashier/orders', () => {
    const auth = requireStaff(['CASHIER', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    return HttpResponse.json(formatWibTodayFilter(db.orders));
  }),

  http.get('/api/v1/cashier/orders/stream', () => {
    const auth = requireStaff(['CASHIER', 'DEVELOPER']);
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
    const auth = requireStaff(['CASHIER', 'DEVELOPER']);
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

    const orderWithQr: OrderDto =
      result.order.payment_method === 'QR' && result.order.order_status === 'WAITING_PAYMENT'
        ? { ...result.order, qris_charge: buildMockQrisCharge(result.order) }
        : result.order;

    broadcastSseEvent({
      type: 'ORDER_CREATED',
      order_id: result.order.id,
      timestamp: new Date().toISOString(),
    });
    return HttpResponse.json(orderWithQr, { status: 201 });
  }),

  http.put('/api/v1/cashier/orders/:orderId/items', async ({ params, request }) => {
    const auth = requireStaff(['CASHIER', 'DEVELOPER']);
    if ('response' in auth) return auth.response;

    const body = await request.json().catch(() => null);
    const parsed = updateOrderItemsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'EMPTY_ORDER_ITEMS', 'Order must contain at least one valid item.');
    }

    const result = updateMockUnpaidOrderItems(String(params.orderId), parsed.data, auth.user);
    if (!result.ok) {
      return jsonError(result.status, result.code, result.message, result.details);
    }

    broadcastSseEvent({
      type: 'ORDER_UPDATED',
      order_id: result.order.id,
      timestamp: new Date().toISOString(),
    });
    return HttpResponse.json(result.order);
  }),

  http.post('/api/v1/cashier/orders/:orderId/verify-payment', async ({ params, request }) => {
    const auth = requireStaff(['CASHIER', 'DEVELOPER']);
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
    const auth = requireStaff(['CASHIER', 'DEVELOPER']);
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
    const auth = requireStaff(['CASHIER', 'DEVELOPER']);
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
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const url = new URL(request.url);
    const range = (url.searchParams.get('range') ?? '30d') as DashboardRange;
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    if (range === 'custom' && dateFrom && dateTo && dateFrom > dateTo) {
      return jsonError(400, 'VALIDATION_ERROR', 'From date must be on or before To date.');
    }
    return HttpResponse.json(computeDashboardSummary(range, dateFrom, dateTo));
  }),

  http.get('/api/v1/admin/products', () => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    return HttpResponse.json({
      categories: db.categories,
      products: db.products.filter((p) => p.archived_at === null),
    });
  }),

  http.post('/api/v1/admin/categories', async ({ request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const body = (await request.json().catch(() => ({}))) as { name?: string };
    const name = body.name?.trim() ?? '';
    if (!name) {
      return jsonError(400, 'INVALID_CATEGORY', 'Category name is required.');
    }
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    if (db.categories.some((c) => c.slug === slug)) {
      return jsonError(409, 'CATEGORY_EXISTS', 'Category already exists.');
    }
    const category = {
      id: crypto.randomUUID(),
      name,
      slug,
      display_order: db.categories.length + 1,
      is_active: true,
    };
    db.categories.push(category);
    return HttpResponse.json(category, { status: 201 });
  }),

  http.post('/api/v1/admin/products', async ({ request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const body = (await request.json().catch(() => ({}))) as Partial<ProductDto>;

    if (!body.name || !body.category_id || typeof body.price_idr !== 'number' || body.price_idr < 1000) {
      return jsonError(400, 'INVALID_PRODUCT', 'Product name, category, and price >= Rp 1.000 are required.');
    }
    if (Array.isArray(body.option_groups)) {
      for (const group of body.option_groups) {
        if (!group.name?.trim() || !Array.isArray(group.options) || group.options.length === 0 || group.options.some((opt) => !opt.name?.trim())) {
          return jsonError(400, 'INVALID_PRODUCT', 'Option group names and option labels cannot be blank.');
        }
      }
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
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'PRODUCT_CREATED',
      before_snapshot_json: null,
      after_snapshot_json: snapshotMockProduct(product),
      created_at: new Date().toISOString(),
    });
    return HttpResponse.json(product, { status: 201 });
  }),

  http.put('/api/v1/admin/products/:id', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const product = db.products.find((p) => p.id === String(params.id) && p.archived_at === null);
    if (!product) return jsonError(404, 'PRODUCT_NOT_FOUND', 'Product not found');

    const body = (await request.json().catch(() => ({}))) as Partial<ProductDto>;
    if (Array.isArray(body.option_groups)) {
      for (const group of body.option_groups) {
        if (!group.name?.trim() || !Array.isArray(group.options) || group.options.length === 0 || group.options.some((opt) => !opt.name?.trim())) {
          return jsonError(400, 'INVALID_PRODUCT', 'Option group names and option labels cannot be blank.');
        }
      }
    }
    const before = snapshotMockProduct(product);

    if (body.name !== undefined) product.name = body.name.trim();
    if (body.description !== undefined) product.description = body.description.trim();
    if (typeof body.price_idr === 'number') product.price_idr = body.price_idr;
    if (typeof body.is_available === 'boolean') product.is_available = body.is_available;
    if (body.image_key !== undefined) product.image_key = body.image_key;
    if (body.image_url !== undefined) product.image_url = body.image_url;
    if (Array.isArray(body.option_groups)) product.option_groups = body.option_groups;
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
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'PRODUCT_UPDATED',
      before_snapshot_json: before,
      after_snapshot_json: snapshotMockProduct(product),
      created_at: new Date().toISOString(),
    });

    return HttpResponse.json(product);
  }),

  http.delete('/api/v1/admin/products/:id', ({ params }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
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
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'PRODUCT_ARCHIVED',
      before_snapshot_json: { name: product.name, is_available: product.is_available, archived_at: null },
      after_snapshot_json: {
        name: product.name,
        is_available: false,
        archived_at: product.archived_at,
      },
      created_at: new Date().toISOString(),
    });
    return HttpResponse.json({ archived: true });
  }),

  http.post('/api/v1/admin/products/:id/image', async ({ params }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const product = db.products.find((p) => p.id === String(params.id));
    if (!product) return jsonError(404, 'PRODUCT_NOT_FOUND', 'Product not found');

    const objectKey = `products/${crypto.randomUUID()}.webp`;
    product.image_key = objectKey;
    return HttpResponse.json({ image_key: objectKey, image_url: product.image_url });
  }),

  http.get('/api/v1/admin/products/:id/audit', ({ params }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    return HttpResponse.json(db.productAuditLogs.filter((l) => l.product_id === String(params.id)));
  }),

  http.get('/api/v1/admin/coupons', () => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    return HttpResponse.json(getMockDb().coupons);
  }),

  http.post('/api/v1/admin/coupons', async ({ request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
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
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const coupon = db.coupons.find((c) => c.id === String(params.id));
    if (!coupon) return jsonError(404, 'COUPON_NOT_FOUND', 'Coupon not found');
    const body = (await request.json().catch(() => ({}))) as { is_active?: boolean };
    if (typeof body.is_active === 'boolean') coupon.is_active = body.is_active;
    return HttpResponse.json(coupon);
  }),

  http.put('/api/v1/admin/coupons/:id', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const coupon = db.coupons.find((c) => c.id === String(params.id));
    if (!coupon) return jsonError(404, 'COUPON_NOT_FOUND', 'Coupon not found');
    const body = await request.json().catch(() => null);
    const parsed = createCouponRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid coupon payload');
    }
    coupon.code = parsed.data.code.trim().toUpperCase();
    coupon.discount_type = parsed.data.discount_type;
    coupon.discount_value = parsed.data.discount_value;
    coupon.min_subtotal_idr = parsed.data.min_subtotal_idr;
    coupon.max_discount_idr = parsed.data.max_discount_idr;
    coupon.max_uses = parsed.data.max_uses;
    coupon.starts_at = parsed.data.starts_at;
    coupon.expires_at = parsed.data.expires_at;
    coupon.is_active = parsed.data.is_active;
    coupon.terms_description = parsed.data.terms_description?.trim() || null;
    coupon.conditions_json = parsed.data.conditions_json ?? [];
    return HttpResponse.json(coupon);
  }),

  http.delete('/api/v1/admin/coupons/:id', ({ params }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const idx = db.coupons.findIndex((c) => c.id === String(params.id));
    if (idx === -1) return jsonError(404, 'COUPON_NOT_FOUND', 'Coupon not found');
    const removed = db.coupons.splice(idx, 1)[0]!;
    return HttpResponse.json({ deleted: true, id: removed.id, code: removed.code });
  }),

  http.get('/api/v1/admin/settings', () => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    return HttpResponse.json(getMockDb().storeSettings);
  }),

  http.put('/api/v1/admin/settings', async ({ request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const body = await request.json().catch(() => null);
    const parsed = updateStoreSettingsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Invalid store settings payload.',
      );
    }
    const db = getMockDb();
    let nextQrBaseUrl = db.storeSettings.qr_base_url ?? null;
    if (parsed.data.qr_base_url !== undefined) {
      if (parsed.data.qr_base_url === null || parsed.data.qr_base_url.trim() === '') {
        nextQrBaseUrl = null;
      } else {
        const checked = validateAndNormalizeQrTargetUrl(parsed.data.qr_base_url);
        if (!checked.ok) {
          return jsonError(400, 'INVALID_QR_TARGET_URL', checked.message);
        }
        nextQrBaseUrl = checked.url;
      }
    }
    db.storeSettings = {
      service_charge_idr:
        parsed.data.service_charge_idr !== undefined
          ? parsed.data.service_charge_idr
          : db.storeSettings.service_charge_idr,
      qr_base_url: nextQrBaseUrl,
      updated_by: auth.user.id,
      updated_at: new Date().toISOString(),
    };
    return HttpResponse.json(db.storeSettings);
  }),

  http.get('/api/v1/admin/orders', ({ request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? url.searchParams.get('search') ?? '').trim().toLowerCase();
    const status = url.searchParams.get('order_status') ?? url.searchParams.get('status') ?? '';
    const method = url.searchParams.get('payment_method') ?? '';
    const tableCode = (url.searchParams.get('table_code') ?? '').trim().toUpperCase();
    const dateFrom = url.searchParams.get('date_from') ?? '';
    const dateTo = url.searchParams.get('date_to') ?? '';

    let orders = db.orders.filter(
      (o) => o.order_status === 'COMPLETED' || o.order_status === 'CANCELLED',
    );
    if (status) orders = orders.filter((o) => o.order_status === status);
    if (method) orders = orders.filter((o) => o.payment_method === method);
    if (tableCode) orders = orders.filter((o) => o.table_code === tableCode);
    if (dateFrom) {
      const fromMs = Date.parse(`${dateFrom}T00:00:00+07:00`);
      if (!Number.isNaN(fromMs)) orders = orders.filter((o) => Date.parse(o.created_at) >= fromMs);
    }
    if (dateTo) {
      const toMs = Date.parse(`${dateTo}T23:59:59+07:00`);
      if (!Number.isNaN(toMs)) orders = orders.filter((o) => Date.parse(o.created_at) <= toMs);
    }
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
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    return HttpResponse.json(db.orderAuditLogs.filter((l) => l.order_id === String(params.id)));
  }),

  http.post('/api/v1/admin/orders/:id/cancel', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;

    const body = (await request.json().catch(() => null)) as { cancel_reason?: unknown } | null;
    const reason = typeof body?.cancel_reason === 'string' ? body.cancel_reason.trim() : '';
    if (reason.length < 2) {
      return jsonError(400, 'VALIDATION_ERROR', 'cancel_reason is required when cancelling an order');
    }

    const result = transitionMockOrderStatus(
      String(params.id),
      { order_status: 'CANCELLED', cancel_reason: reason },
      auth.user,
    );
    if (!result.ok) {
      return jsonError(result.status, result.code, result.message);
    }

    broadcastSseEvent({
      type: 'ORDER_CANCELLED',
      order_id: result.order.id,
      timestamp: new Date().toISOString(),
    });
    return HttpResponse.json(result.order);
  }),

  http.get('/api/v1/admin/sales', ({ request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const url = new URL(request.url);
    const period = (url.searchParams.get('period') ?? 'TODAY') as SalesPeriod;
    const paymentMethod = url.searchParams.get('payment_method');
    const couponCode = url.searchParams.get('coupon_code');
    const specificDate = url.searchParams.get('specific_date');
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    return HttpResponse.json(
      computeSalesSummary(period, paymentMethod, couponCode, specificDate, dateFrom, dateTo),
    );
  }),

  http.post('/api/v1/admin/sales/export', async ({ request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const body = (await request.json().catch(() => ({}))) as {
      period?: SalesPeriod;
      format?: 'PDF' | 'XLSX';
      date_mode?: string;
      specific_date?: string;
      date_from?: string;
      date_to?: string;
      payment_method?: string;
      coupon_code?: string;
    };
    const format = body.format === 'XLSX' ? 'XLSX' : 'PDF';
    const period: SalesPeriod = body.period ?? 'TODAY';
    const summary = computeSalesSummary(
      period,
      body.payment_method,
      body.coupon_code,
      body.specific_date,
      body.date_from,
      body.date_to,
    );

    const log = {
      id: crypto.randomUUID(),
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_full_name: auth.user.full_name,
      period: summary.period,
      filter_snapshot_json: {
        format,
        date_mode:
          body.date_mode ??
          (body.specific_date ? 'SPECIFIC_DATE' : body.date_from || body.date_to ? 'DATE_RANGE' : 'PERIOD'),
        date_from_wib: summary.date_from_wib,
        date_to_wib: summary.date_to_wib,
        payment_method: body.payment_method ?? 'ALL',
        ...(body.coupon_code ? { coupon_code: body.coupon_code } : {}),
      },
      invoice_count: summary.invoice_count,
      total_revenue_idr: summary.total_revenue_idr,
      total_rounding_nominal_idr: summary.total_rounding_nominal_idr,
      exported_at: new Date().toISOString(),
    };
    db.salesExportLogs.unshift(log);

    const rangeSlug =
      summary.date_from_wib === summary.date_to_wib
        ? summary.date_from_wib
        : `${summary.date_from_wib}-to-${summary.date_to_wib}`;

    if (format === 'XLSX') {
      // Minimal valid ZIP/XLSX signature stub for @mock browser download verification
      const xlsxStub = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
      return new HttpResponse(xlsxStub, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="starsglu-sales-${rangeSlug}.xlsx"`,
        },
      });
    }

    const pdfStub = `%PDF-1.4\n% StarsGlu Cafe Sales Report (${summary.period} ${rangeSlug}) Total: ${summary.total_revenue_idr}\n%%EOF`;
    return new HttpResponse(pdfStub, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="starsglu-sales-${rangeSlug}.pdf"`,
      },
    });
  }),

  http.post('/api/v1/admin/sales/export-pdf', async ({ request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const body = (await request.json().catch(() => ({}))) as {
      period?: SalesPeriod;
      specific_date?: string;
      date_from?: string;
      date_to?: string;
      payment_method?: string;
      coupon_code?: string;
    };
    const period: SalesPeriod = body.period ?? 'TODAY';
    const summary = computeSalesSummary(
      period,
      body.payment_method,
      body.coupon_code,
      body.specific_date,
      body.date_from,
      body.date_to,
    );

    const log = {
      id: crypto.randomUUID(),
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_full_name: auth.user.full_name,
      period: summary.period,
      filter_snapshot_json: {
        format: 'PDF',
        date_from_wib: summary.date_from_wib,
        date_to_wib: summary.date_to_wib,
        payment_method: body.payment_method ?? 'ALL',
        ...(body.coupon_code ? { coupon_code: body.coupon_code } : {}),
      },
      invoice_count: summary.invoice_count,
      total_revenue_idr: summary.total_revenue_idr,
      total_rounding_nominal_idr: summary.total_rounding_nominal_idr,
      exported_at: new Date().toISOString(),
    };
    db.salesExportLogs.unshift(log);

    const pdfStub = `%PDF-1.4\n% StarsGlu Cafe Sales Report (${summary.period}) Total: ${summary.total_revenue_idr}\n%%EOF`;
    return new HttpResponse(pdfStub, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="starsglu-sales-${summary.period.toLowerCase()}.pdf"`,
      },
    });
  }),

  http.get('/api/v1/admin/sales/export-history', ({ request }) => {
    const auth = requireStaff(['DEVELOPER']);
    if ('response' in auth) return auth.response;
    const url = new URL(request.url);
    const actor = url.searchParams.get('actor') ?? '';
    const fullName = url.searchParams.get('full_name') ?? '';
    const format = url.searchParams.get('format') ?? 'ALL';
    return HttpResponse.json(
      filterAndPaginateAudit(
        getMockDb().salesExportLogs,
        (item) => item.exported_at,
        url,
        (item) =>
          textIncludes(item.actor_username, actor) &&
          textIncludes(item.actor_full_name, fullName) &&
          (format === 'ALL' || item.filter_snapshot_json.format === format),
      ),
    );
  }),

  http.get('/api/v1/admin/tables', () => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const savedBase = db.storeSettings.qr_base_url ?? null;
    const baseMenuUrl = savedBase ?? `${resolvePublicAppOrigin()}/menu`;
    return HttpResponse.json({
      tables: db.tables
        .filter((t) => t.table_code !== 'COUNTER' && t.table_code !== 'TAKE_AWAY')
        .map((t) => ({
          ...t,
          qr_target: buildPerTableQrUrl(baseMenuUrl, t.table_code),
        })),
      universal_qr_url: baseMenuUrl,
      universal_qr_target: baseMenuUrl,
      qr_base_url: savedBase,
    });
  }),

  http.put('/api/v1/admin/tables/universal-qr', async ({ request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const body = await request.json().catch(() => null);
    const parsed = updateUniversalQrTargetRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        400,
        'INVALID_QR_TARGET_URL',
        parsed.error.issues[0]?.message ?? 'Invalid Universal QR target URL.',
      );
    }

    let nextQrBaseUrl: string | null = null;
    if (parsed.data.qr_base_url !== null && parsed.data.qr_base_url.trim() !== '') {
      const checked = validateAndNormalizeQrTargetUrl(parsed.data.qr_base_url);
      if (!checked.ok) {
        return jsonError(400, 'INVALID_QR_TARGET_URL', checked.message);
      }
      nextQrBaseUrl = checked.url;
    }

    const db = getMockDb();
    db.storeSettings = {
      ...db.storeSettings,
      qr_base_url: nextQrBaseUrl,
      updated_by: auth.user.id,
      updated_at: new Date().toISOString(),
    };
    const baseMenuUrl = nextQrBaseUrl ?? `${resolvePublicAppOrigin()}/menu`;
    return HttpResponse.json({
      tables: db.tables
        .filter((t) => t.table_code !== 'COUNTER' && t.table_code !== 'TAKE_AWAY')
        .map((t) => ({
          ...t,
          qr_target: buildPerTableQrUrl(baseMenuUrl, t.table_code),
        })),
      universal_qr_url: baseMenuUrl,
      universal_qr_target: baseMenuUrl,
      qr_base_url: nextQrBaseUrl,
    });
  }),

  http.post('/api/v1/admin/tables', async ({ request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const body = (await request.json().catch(() => ({}))) as {
      table_code?: string;
      label?: string | null;
      is_active?: boolean;
    };
    const code = (body.table_code ?? '').trim().toUpperCase();
    if (!TABLE_CODE_REGEX.test(code)) {
      return jsonError(400, 'INVALID_TABLE_CODE', 'Table code must be 2–10 uppercase letters, digits, or hyphens.');
    }
    if (db.tables.some((t) => t.table_code === code)) {
      return jsonError(409, 'TABLE_EXISTS', `Table ${code} already exists.`);
    }
    const cleanLabel = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 60) : null;
    const created = {
      id: crypto.randomUUID(),
      table_code: code,
      label: cleanLabel,
      is_active: body.is_active ?? true,
    };
    db.tables.push(created);
    const baseMenuUrl = db.storeSettings.qr_base_url ?? `${resolvePublicAppOrigin()}/menu`;
    return HttpResponse.json(
      code === 'COUNTER' || code === 'TAKE_AWAY'
        ? created
        : { ...created, qr_target: buildPerTableQrUrl(baseMenuUrl, code) },
      { status: 201 },
    );
  }),

  http.put('/api/v1/admin/tables/:id', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const table = db.tables.find((t) => t.id === String(params.id));
    if (!table) return jsonError(404, 'TABLE_NOT_FOUND', 'Table not found');
    const body = (await request.json().catch(() => ({}))) as {
      table_code?: string;
      label?: string | null;
      is_active?: boolean;
    };
    if (body.table_code !== undefined) {
      const code = body.table_code.trim().toUpperCase();
      if (!TABLE_CODE_REGEX.test(code)) {
        return jsonError(400, 'INVALID_TABLE_CODE', 'Invalid table code format.');
      }
      if (db.tables.some((t) => t.id !== table.id && t.table_code === code)) {
        return jsonError(409, 'TABLE_EXISTS', `Table ${code} already exists.`);
      }
      table.table_code = code;
    }
    if (body.label !== undefined) {
      table.label =
        typeof body.label === 'string' && body.label.trim()
          ? body.label.trim().slice(0, 60)
          : null;
    }
    if (typeof body.is_active === 'boolean') table.is_active = body.is_active;
    return HttpResponse.json(table);
  }),

  http.patch('/api/v1/admin/tables/:id', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const table = getMockDb().tables.find((t) => t.id === String(params.id));
    if (!table) return jsonError(404, 'TABLE_NOT_FOUND', 'Table not found');
    const body = (await request.json().catch(() => ({}))) as { is_active?: boolean };
    if (typeof body.is_active === 'boolean') table.is_active = body.is_active;
    return HttpResponse.json(table);
  }),

  http.delete('/api/v1/admin/tables/:id', ({ params }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const idx = db.tables.findIndex((t) => t.id === String(params.id));
    if (idx === -1) return jsonError(404, 'TABLE_NOT_FOUND', 'Table not found');
    const table = db.tables[idx]!;
    if (table.table_code === 'COUNTER' || table.table_code === 'TAKE_AWAY') {
      return jsonError(409, 'CANNOT_DELETE_SYSTEM_TABLE', `System destination ${table.table_code} cannot be deleted.`);
    }
    db.tables.splice(idx, 1);
    return HttpResponse.json({
      deleted: true,
      id: table.id,
      table_code: table.table_code,
    });
  }),

  http.get('/api/v1/admin/staff', () => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    return HttpResponse.json(getMockDb().staffUsers);
  }),

  http.get('/api/v1/admin/staff/audit', ({ request }) => {
    const auth = requireStaff(['DEVELOPER']);
    if ('response' in auth) return auth.response;
    const url = new URL(request.url);
    const actor = url.searchParams.get('actor') ?? '';
    const fullName = url.searchParams.get('full_name') ?? '';
    const action = (url.searchParams.get('action') ?? 'ALL') as StaffAuditActionFilter;
    return HttpResponse.json(
      filterAndPaginateAudit(
        getMockDb().staffAuditLogs,
        (item) => item.created_at,
        url,
        (item) =>
          textIncludes(item.actor_username, actor) &&
          textIncludes(item.actor_full_name, fullName) &&
          matchesStaffAuditAction(action, item),
      ),
    );
  }),

  http.post('/api/v1/admin/staff/:id/totp/setup', ({ params }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const staff = db.staffUsers.find((u) => u.id === String(params.id));
    if (!staff) return jsonError(404, 'STAFF_NOT_FOUND', 'Staff user not found');
    if (staff.role === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(403, 'FORBIDDEN', 'ADMIN accounts cannot modify DEVELOPER accounts.');
    }
    if (staff.status !== 'ACTIVE') {
      return jsonError(409, 'ACCOUNT_NOT_ACTIVE', 'Only ACTIVE staff accounts can enable 2FA.');
    }
    if (staff.totp_enabled) {
      return jsonError(409, 'TOTP_ALREADY_ENABLED', '2FA is already enabled for this account.');
    }

    const pendingSecret = generateMockTotpSecret();
    const otpauthUrl = buildTotpOtpAuthUrl(staff.username, pendingSecret);
    const qrCodeDataUrl = generateQrSvgDataUrl(otpauthUrl);
    const setupToken = crypto.randomUUID();
    db.adminTotpSetups[setupToken] = {
      targetUserId: staff.id,
      actorUserId: auth.user.id,
      pendingSecret,
      expiresAtMs: Date.now() + TOTP_CHALLENGE_TTL_SECONDS * 1000,
    };

    return HttpResponse.json({
      setup_token: setupToken,
      expires_in_seconds: TOTP_CHALLENGE_TTL_SECONDS,
      qr_code_data_url: qrCodeDataUrl,
    });
  }),

  http.post('/api/v1/admin/staff/:id/totp/confirm', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const staff = db.staffUsers.find((u) => u.id === String(params.id));
    if (!staff) return jsonError(404, 'STAFF_NOT_FOUND', 'Staff user not found');
    if (staff.role === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(403, 'FORBIDDEN', 'ADMIN accounts cannot modify DEVELOPER accounts.');
    }

    const body = await request.json().catch(() => null);
    const parsed = adminTotpConfirmRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'INVALID_TOTP_FORMAT', 'Valid setup_token and 6-digit code are required.');
    }

    const setupRecord = db.adminTotpSetups[parsed.data.setup_token];
    if (!setupRecord || setupRecord.targetUserId !== staff.id || Date.now() > setupRecord.expiresAtMs) {
      delete db.adminTotpSetups[parsed.data.setup_token];
      return jsonError(401, 'TOTP_CHALLENGE_EXPIRED', '2FA QR setup session has expired.');
    }

    const fails = db.totpFailedAttempts[staff.id] ?? 0;
    if (fails >= TOTP_MAX_FAILED_ATTEMPTS) {
      return jsonError(
        429,
        'TOTP_LOCKED',
        'Too many failed 2FA attempts. Please wait 5 minutes before trying again.',
      );
    }

    if (!verifyTotpCode(setupRecord.pendingSecret, parsed.data.totp_code)) {
      const nextFails = fails + 1;
      db.totpFailedAttempts[staff.id] = nextFails;
      if (nextFails >= TOTP_MAX_FAILED_ATTEMPTS) {
        delete db.adminTotpSetups[parsed.data.setup_token];
        return jsonError(
          429,
          'TOTP_LOCKED',
          'Too many failed 2FA attempts. Please wait 5 minutes before trying again.',
        );
      }
      return jsonError(400, 'INVALID_TOTP_CODE', 'Incorrect 6-digit Google Authenticator code.', {
        attempts_remaining: TOTP_MAX_FAILED_ATTEMPTS - nextFails,
      });
    }

    delete db.adminTotpSetups[parsed.data.setup_token];
    delete db.totpFailedAttempts[staff.id];

    const backupCodes = generateMockBackupCodes(TOTP_BACKUP_CODE_COUNT);
    db.staffTotpSecrets[staff.id] = setupRecord.pendingSecret;
    db.staffBackupCodes[staff.id] = backupCodes.map(normalizeBackupCode);
    staff.totp_enabled = true;
    staff.totp_enrolled_at = new Date().toISOString();

    db.staffAuditLogs.unshift({
      id: crypto.randomUUID(),
      staff_id: staff.id,
      target_username: staff.username,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'TOTP_ENROLLED',
      summary: `Enabled Google Authenticator 2FA for @${staff.username} (${staff.role}); generated ${TOTP_BACKUP_CODE_COUNT} backup recovery codes.`,
      created_at: new Date().toISOString(),
    });

    return HttpResponse.json({ user: staff, backup_codes: backupCodes });
  }),

  http.patch('/api/v1/admin/staff/:id', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const staff = db.staffUsers.find((u) => u.id === String(params.id));
    if (!staff) return jsonError(404, 'STAFF_NOT_FOUND', 'Staff user not found');
    if (staff.role === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(403, 'FORBIDDEN', 'ADMIN accounts cannot modify DEVELOPER accounts.');
    }

    const body = await request.json().catch(() => null);
    const parsed = updateStaffRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Invalid staff account update details.',
      );
    }

    const nextRole = parsed.data.role ?? staff.role;
    if (nextRole === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(403, 'FORBIDDEN', 'Only DEVELOPER accounts can assign the DEVELOPER role.');
    }
    if (staff.id === auth.user.id && nextRole !== staff.role) {
      return jsonError(409, 'CANNOT_SELF_DEMOTE', 'You cannot change your own active role.');
    }
    const emailLower = parsed.data.email.toLowerCase();
    if (db.staffUsers.some((u) => u.id !== staff.id && u.email.toLowerCase() === emailLower)) {
      return jsonError(409, 'EMAIL_ALREADY_EXISTS', 'A staff account with this email already exists.');
    }

    const prevFullName = staff.full_name;
    const prevRole = staff.role;
    staff.full_name = parsed.data.full_name;
    staff.email = emailLower;
    staff.phone_number = parsed.data.phone_number;
    staff.role = nextRole;

    db.staffAuditLogs.unshift({
      id: crypto.randomUUID(),
      staff_id: staff.id,
      target_username: staff.username,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'STAFF_PROFILE_UPDATED',
      summary: `Updated account @${staff.username} (full name "${prevFullName}" -> "${staff.full_name}").`,
      created_at: new Date().toISOString(),
    });
    if (prevRole !== nextRole) {
      db.staffAuditLogs.unshift({
        id: crypto.randomUUID(),
        staff_id: staff.id,
        target_username: staff.username,
        actor_user_id: auth.user.id,
        actor_username: auth.user.username,
        actor_full_name: auth.user.full_name,
        actor_role: auth.user.role,
        action: 'STAFF_ROLE_CHANGED',
        summary: `Changed ${staff.username} role from ${prevRole} to ${nextRole}.`,
        created_at: new Date().toISOString(),
      });
    }

    return HttpResponse.json(staff);
  }),

  http.post('/api/v1/admin/staff', async ({ request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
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

    if (parsed.data.role === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(403, 'FORBIDDEN', 'Only DEVELOPER accounts can create DEVELOPER accounts.');
    }

    const result = createMockStaffUser(parsed.data);
    if (!result.ok) {
      return jsonError(result.status, result.code, result.message);
    }
    getMockDb().staffAuditLogs.unshift({
      id: crypto.randomUUID(),
      staff_id: result.staff.id,
      target_username: result.staff.username,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'STAFF_CREATED_PENDING_OTP',
      summary: `Created ${result.staff.role} account ${result.staff.username} (${result.staff.email}); dispatched 6-digit Email OTP.`,
      created_at: new Date().toISOString(),
    });
    return HttpResponse.json(result.staff, { status: 201 });
  }),

  http.post('/api/v1/admin/staff/:id/verify-otp', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const staff = db.staffUsers.find((u) => u.id === String(params.id));
    if (!staff) return jsonError(404, 'STAFF_NOT_FOUND', 'Staff user not found');
    if (staff.role === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(403, 'FORBIDDEN', 'ADMIN accounts cannot modify DEVELOPER accounts.');
    }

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
    db.staffAuditLogs.unshift({
      id: crypto.randomUUID(),
      staff_id: staff.id,
      target_username: staff.username,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'STAFF_EMAIL_OTP_VERIFIED',
      summary: `Verified Email OTP for ${staff.username}; status set to ACTIVE.`,
      created_at: new Date().toISOString(),
    });
    return HttpResponse.json(staff);
  }),

  http.post('/api/v1/admin/staff/:id/resend-otp', ({ params }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const staff = db.staffUsers.find((u) => u.id === String(params.id));
    if (!staff) return jsonError(404, 'STAFF_NOT_FOUND', 'Staff user not found');
    if (staff.role === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(403, 'FORBIDDEN', 'ADMIN accounts cannot modify DEVELOPER accounts.');
    }

    db.staffOtps[staff.id] = {
      code: MOCK_DEFAULT_OTP,
      expiresAtMs: Date.now() + 600_000,
      attempts: 0,
      lastSentAtMs: Date.now(),
    };
    db.staffAuditLogs.unshift({
      id: crypto.randomUUID(),
      staff_id: staff.id,
      target_username: staff.username,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'STAFF_OTP_RESENT',
      summary: `Re-sent 6-digit Email OTP to ${staff.email}.`,
      created_at: new Date().toISOString(),
    });
    return HttpResponse.json({ sent: true, cooldown_seconds: 60 });
  }),

  http.post('/api/v1/admin/staff/:id/reset-password', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const staff = db.staffUsers.find((u) => u.id === String(params.id));
    if (!staff) return jsonError(404, 'STAFF_NOT_FOUND', 'Staff user not found');
    if (staff.role === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(403, 'FORBIDDEN', 'ADMIN accounts cannot modify DEVELOPER accounts.');
    }

    const body = (await request.json().catch(() => ({}))) as {
      password?: string;
      retype_password?: string;
      otp_code?: string;
    };
    if (!body.password || !body.retype_password) {
      return jsonError(400, 'VALIDATION_ERROR', 'Password and Retype Password are required.');
    }
    if (body.password !== body.retype_password) {
      return jsonError(400, 'PASSWORD_MISMATCH', 'Password and Retype Password must match.');
    }
    // Enforce same password policy via regex check
    if (
      body.password.length < 8 ||
      !/[A-Z]/.test(body.password) ||
      !/[a-z]/.test(body.password) ||
      !/[0-9]/.test(body.password) ||
      !/[!@#$%^&*()_+\-=[\]{}|;:,.<>?]/.test(body.password)
    ) {
      return jsonError(
        400,
        'WEAK_PASSWORD',
        'Password must be >= 8 chars with uppercase, lowercase, digit, and symbol.',
      );
    }
    if (body.otp_code !== undefined && body.otp_code !== MOCK_DEFAULT_OTP) {
      return jsonError(400, 'INVALID_OTP', 'Incorrect 6-digit verification code.');
    }

    db.staffPasswords[staff.id] = body.password;
    db.staffAuditLogs.unshift({
      id: crypto.randomUUID(),
      staff_id: staff.id,
      target_username: staff.username,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'STAFF_PASSWORD_RESET',
      summary: `Reset password for ${staff.username} (${staff.role}).`,
      created_at: new Date().toISOString(),
    });
    return HttpResponse.json({ ok: true });
  }),

  http.post('/api/v1/admin/staff/:id/reset-2fa', ({ params }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const staff = db.staffUsers.find((u) => u.id === String(params.id));
    if (!staff) return jsonError(404, 'STAFF_NOT_FOUND', 'Staff user not found');
    if (staff.role === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(
        403,
        'FORBIDDEN',
        'ADMIN accounts cannot modify or reset DEVELOPER accounts.',
      );
    }

    staff.totp_enabled = false;
    staff.totp_enrolled_at = null;
    delete db.staffTotpSecrets[staff.id];
    delete db.staffBackupCodes[staff.id];
    delete db.totpFailedAttempts[staff.id];
    if (db.currentStaffId === staff.id) {
      setAuthenticatedStaffId(null);
    }

    db.staffAuditLogs.unshift({
      id: crypto.randomUUID(),
      staff_id: staff.id,
      target_username: staff.username,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'TOTP_RESET_BY_ADMIN',
      summary: `Reset Google Authenticator 2FA for @${staff.username} (${staff.role}); cleared secret & backup codes and revoked active sessions.`,
      created_at: new Date().toISOString(),
    });

    return HttpResponse.json(staff);
  }),

  http.patch('/api/v1/admin/staff/:id/role', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const targetId = String(params.id);
    if (targetId === auth.user.id) {
      return jsonError(
        409,
        'CANNOT_SELF_DEMOTE',
        'You cannot change your own active Admin role.',
      );
    }
    const staff = db.staffUsers.find((u) => u.id === targetId);
    if (!staff) return jsonError(404, 'STAFF_NOT_FOUND', 'Staff user not found');
    if (staff.role === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(403, 'FORBIDDEN', 'ADMIN accounts cannot modify DEVELOPER accounts.');
    }

    const body = (await request.json().catch(() => ({}))) as { role?: StaffRole };
    if (body.role !== 'DEVELOPER' && body.role !== 'ADMIN' && body.role !== 'CASHIER') {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid staff role.');
    }
    if (body.role === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(403, 'FORBIDDEN', 'Only DEVELOPER accounts can assign the DEVELOPER role.');
    }
    const prevRole = staff.role;
    staff.role = body.role;
    db.staffAuditLogs.unshift({
      id: crypto.randomUUID(),
      staff_id: staff.id,
      target_username: staff.username,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'STAFF_ROLE_CHANGED',
      summary: `Changed ${staff.username} role from ${prevRole} to ${body.role}.`,
      created_at: new Date().toISOString(),
    });
    return HttpResponse.json(staff);
  }),

  http.patch('/api/v1/admin/staff/:id/status', async ({ params, request }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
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
    if (staff.role === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(403, 'FORBIDDEN', 'ADMIN accounts cannot modify DEVELOPER accounts.');
    }

    const body = await request.json().catch(() => null);
    const parsed = updateStaffStatusRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid staff status.');
    }

    const prevStatus = staff.status;
    staff.status = parsed.data.status;
    db.staffAuditLogs.unshift({
      id: crypto.randomUUID(),
      staff_id: staff.id,
      target_username: staff.username,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'STAFF_STATUS_CHANGED',
      summary: `Updated ${staff.username} status from ${prevStatus} to ${parsed.data.status}.`,
      created_at: new Date().toISOString(),
    });
    return HttpResponse.json(staff);
  }),

  http.delete('/api/v1/admin/staff/:id', ({ params }) => {
    const auth = requireStaff(['ADMIN', 'DEVELOPER']);
    if ('response' in auth) return auth.response;
    const db = getMockDb();
    const targetId = String(params.id);

    if (targetId === auth.user.id) {
      return jsonError(400, 'CANNOT_DELETE_SELF', 'You cannot delete your own active account.');
    }

    const idx = db.staffUsers.findIndex((u) => u.id === targetId);
    if (idx === -1) return jsonError(404, 'STAFF_NOT_FOUND', 'Staff user not found');
    const target = db.staffUsers[idx]!;

    if (target.role === 'DEVELOPER' && auth.user.role !== 'DEVELOPER') {
      return jsonError(403, 'FORBIDDEN', 'ADMIN accounts cannot delete DEVELOPER accounts.');
    }

    if (target.role === 'DEVELOPER' && target.status === 'ACTIVE') {
      const activeDevs = db.staffUsers.filter(
        (u) => u.role === 'DEVELOPER' && u.status === 'ACTIVE',
      ).length;
      if (activeDevs <= 1) {
        return jsonError(409, 'LAST_DEVELOPER', 'Cannot delete the final active DEVELOPER account.');
      }
    }

    db.staffUsers.splice(idx, 1);
    delete db.staffPasswords[target.id];
    delete db.staffOtps[target.id];

    // Preserve historical snapshots (actor_user_id -> null, username & full name retained)
    for (const log of db.orderAuditLogs) {
      if (log.actor_user_id === target.id) {
        log.actor_username = log.actor_username ?? target.username;
        log.actor_full_name = log.actor_full_name || target.full_name;
        log.actor_user_id = null;
      }
    }
    for (const log of db.productAuditLogs) {
      if (log.actor_user_id === target.id) {
        log.actor_username = log.actor_username ?? target.username;
        log.actor_user_id = null;
      }
    }
    for (const log of db.salesExportLogs) {
      if (log.actor_user_id === target.id) {
        log.actor_username = log.actor_username ?? target.username;
        log.actor_full_name = log.actor_full_name || target.full_name;
        log.actor_user_id = null;
      }
    }
    for (const log of db.staffAuditLogs) {
      if (log.staff_id === target.id) log.staff_id = null;
      if (log.actor_user_id === target.id) log.actor_user_id = null;
    }

    db.staffAuditLogs.unshift({
      id: crypto.randomUUID(),
      staff_id: null,
      target_username: target.username,
      actor_user_id: auth.user.id,
      actor_username: auth.user.username,
      actor_full_name: auth.user.full_name,
      actor_role: auth.user.role,
      action: 'STAFF_DELETED',
      summary: `Deleted ${target.role} account @${target.username} (${target.email}); historical audit & invoice snapshots preserved.`,
      created_at: new Date().toISOString(),
    });

    return HttpResponse.json({
      deleted: true,
      id: target.id,
      username: target.username,
    });
  }),
];
