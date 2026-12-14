import assert from 'node:assert/strict';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildPerTableQrUrl,
  validateAndNormalizeQrTargetUrl,
  type CategoryDto,
  type MenuResponse,
  type ProductAuditLogDto,
  type ProductDto,
  type TableDto,
} from '@starsglu/contracts';
import { buildApp } from '../../src/app.js';
import { createPgPool } from '../../src/infra/db.js';
import { runMigrations } from '../../src/infra/migrate.js';
import { createRedisClients } from '../../src/infra/redis.js';
import { seedDatabase } from '../../src/infra/seed.js';
import { loginStaffWithTotp, TEST_TOTP_SECRETS } from './authTestHelper.js';

function extractCookieValue(res: Response, name: string): string {
  const setCookie = res.headers.get('set-cookie');
  assert.ok(setCookie, `Expected Set-Cookie header for ${name}`);
  const match = setCookie.match(new RegExp(`${name}=([^;]+)`));
  assert.ok(match?.[1], `Expected cookie ${name} in Set-Cookie`);
  return match[1];
}

function resolveExpectedDefaultUniversalQrUrl(
  fallbackProto: 'http' | 'https',
  fallbackHost: string,
): string {
  const configuredBase = (
    process.env.PUBLIC_APP_URL ??
    process.env.APP_PUBLIC_BASE_URL ??
    process.env.PUBLIC_BASE_URL ??
    ''
  ).trim();

  if (configuredBase) {
    const normalized = validateAndNormalizeQrTargetUrl(`${configuredBase.replace(/\/+$/, '')}/menu`);
    if (normalized.ok) {
      return normalized.url;
    }
  }

  return `${fallbackProto}://${fallbackHost}/menu`;
}

describe('Catalog CRUD, Tables Registry, MinIO Image Upload & Product Audit (US-10)', () => {
  const pool = createPgPool();
  const redis = createRedisClients();
  const app = buildApp({ logger: false, pool, redis: redis.client });

  let baseUrl = '';
  let adminCookie = '';
  let cashierCookie = '';

  const createdProductIds: string[] = [];
  const createdCategoryIds: string[] = [];
  const createdTableIds: string[] = [];
  const guestSessionIds: string[] = [];

  beforeAll(async () => {
    await runMigrations(pool);
    await seedDatabase(pool);
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });

    const adminAuth = await loginStaffWithTotp(
      baseUrl,
      'admin',
      'StarsGluAdmin#2026',
      TEST_TOTP_SECRETS.admin,
    );
    adminCookie = adminAuth.cookie;

    const cashierAuth = await loginStaffWithTotp(
      baseUrl,
      'cashier',
      'StarsGluCashier#2026',
      TEST_TOTP_SECRETS.cashier,
    );
    cashierCookie = cashierAuth.cookie;
  });

  afterAll(async () => {
    for (const sid of guestSessionIds) {
      await redis.client.del(`guest:session:${sid}`);
    }
    if (createdProductIds.length > 0) {
      await pool.query(`DELETE FROM products WHERE id = ANY($1::uuid[])`, [createdProductIds]);
    }
    if (createdCategoryIds.length > 0) {
      await pool.query(`DELETE FROM categories WHERE id = ANY($1::uuid[])`, [createdCategoryIds]);
    }
    if (createdTableIds.length > 0) {
      await pool.query(`DELETE FROM cafe_tables WHERE id = ANY($1::uuid[])`, [createdTableIds]);
    }
    // Restore Cappuccino Latte availability just in case
    await pool.query(
      `UPDATE products SET is_available = TRUE WHERE id = '22222222-2222-4222-8222-222222222201'`,
    );
    await app.close();
    await redis.close();
    await pool.end();
  });

  it('GET /api/v1/menu issues guest_session_id cookie with 2h Redis sliding TTL and filters by q, category, inStock, tag, sort', async () => {
    const res = await fetch(
      `${baseUrl}/api/v1/menu?q=Latte&category=Coffee&inStock=true&tag=Iced&sort=price_asc`,
    );
    expect(res.status).toBe(200);

    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie.toLowerCase()).toContain('httponly');
    expect(setCookie.toLowerCase()).toContain('samesite=lax');
    const guestSid = extractCookieValue(res, 'guest_session_id');
    guestSessionIds.push(guestSid);

    const ttl = await redis.client.ttl(`guest:session:${guestSid}`);
    expect(ttl).toBeGreaterThan(7000);
    expect(ttl).toBeLessThanOrEqual(7200);

    const body = (await res.json()) as MenuResponse;
    expect(body.categories.length).toBeGreaterThanOrEqual(3);
    expect(body.tables.length).toBeGreaterThanOrEqual(20);
    expect(body.tables.some((t) => t.table_code === 'COUNTER')).toBe(false);
    expect(body.products.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < body.products.length; i += 1) {
      expect(body.products[i]!.price_idr).toBeGreaterThanOrEqual(body.products[i - 1]!.price_idr);
    }
    for (const product of body.products) {
      expect(product.category_name).toBe('Coffee');
      expect(product.name.toLowerCase()).toContain('latte');
      expect(product.is_available).toBe(true);
    }

    // Reusing cookie keeps the same session ID and refreshes TTL
    const res2 = await fetch(`${baseUrl}/api/v1/menu`, {
      headers: { cookie: `guest_session_id=${guestSid}` },
    });
    expect(res2.status).toBe(200);
    const refreshedSid = extractCookieValue(res2, 'guest_session_id');
    expect(refreshedSid).toBe(guestSid);
  });

  it('admin creates category & product with option groups, updates, soft-archives, and logs product_audit_logs', async () => {
    const uniqueSuffix = Date.now().toString().slice(-6);
    const catRes = await fetch(`${baseUrl}/api/v1/admin/categories`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ name: `Seasonal ${uniqueSuffix}` }),
    });
    expect(catRes.status).toBe(201);
    const category = (await catRes.json()) as CategoryDto;
    createdCategoryIds.push(category.id);

    const createRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        category_id: category.id,
        name: `Cold Brew Tonic ${uniqueSuffix}`,
        description: 'Bright citrus cold brew over tonic.',
        price_idr: 35000,
        is_available: true,
        option_groups: [
          {
            name: 'Temperature',
            selection_type: 'SINGLE',
            is_required: true,
            display_order: 1,
            options: [{ name: 'Iced', price_delta_idr: 0, is_available: true, display_order: 1 }],
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as ProductDto;
    createdProductIds.push(created.id);
    expect(created.price_idr).toBe(35000);
    expect(created.option_groups).toHaveLength(1);
    expect(created.option_groups[0]?.options[0]?.name).toBe('Iced');

    // Update product
    const updateRes = await fetch(`${baseUrl}/api/v1/admin/products/${created.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        name: `Cold Brew Tonic Reserve ${uniqueSuffix}`,
        price_idr: 38000,
      }),
    });
    expect(updateRes.status).toBe(200);
    const updated = (await updateRes.json()) as ProductDto;
    expect(updated.price_idr).toBe(38000);

    // Soft-archive product
    const deleteRes = await fetch(`${baseUrl}/api/v1/admin/products/${created.id}`, {
      method: 'DELETE',
      headers: { cookie: adminCookie },
    });
    expect(deleteRes.status).toBe(200);

    // Hidden from public menu and admin active products list
    const menuRes = await fetch(`${baseUrl}/api/v1/menu?q=${encodeURIComponent(uniqueSuffix)}`);
    const menuBody = (await menuRes.json()) as MenuResponse;
    expect(menuBody.products.some((p) => p.id === created.id)).toBe(false);

    // Audit logs include PRODUCT_CREATED, PRODUCT_UPDATED, PRODUCT_ARCHIVED
    const auditRes = await fetch(`${baseUrl}/api/v1/admin/products/${created.id}/audit`, {
      headers: { cookie: adminCookie },
    });
    expect(auditRes.status).toBe(200);
    const logs = (await auditRes.json()) as ProductAuditLogDto[];
    const actions = logs.map((l) => l.action);
    expect(actions).toContain('PRODUCT_CREATED');
    expect(actions).toContain('PRODUCT_UPDATED');
    expect(actions).toContain('PRODUCT_ARCHIVED');
    for (const log of logs) {
      expect(log.actor_username).toBe('admin');
      expect(log.actor_full_name).toBe('Sari Wulandari');
    }
    const updatedLog = logs.find((l) => l.action === 'PRODUCT_UPDATED');
    expect(updatedLog?.before_snapshot_json?.price_idr).toBe(35000);
    expect(updatedLog?.after_snapshot_json?.price_idr).toBe(38000);
  });

  it('POST /api/v1/admin/products/:id/image uploads <= 2MB PNG to MinIO with UUID key and rejects >2MB or SVG', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        category_id: '11111111-1111-4111-8111-111111111101',
        name: `Image Upload Latte ${Date.now()}`,
        description: 'Testing MinIO upload',
        price_idr: 31000,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as ProductDto;
    createdProductIds.push(created.id);

    // Minimal valid 1x1 PNG bytes
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const validForm = new FormData();
    validForm.append('file', new Blob([pngBytes], { type: 'image/png' }), 'latte.png');

    const uploadRes = await fetch(`${baseUrl}/api/v1/admin/products/${created.id}/image`, {
      method: 'POST',
      headers: { cookie: adminCookie },
      body: validForm,
    });
    expect(uploadRes.status).toBe(200);
    const uploaded = (await uploadRes.json()) as { image_key: string; image_url: string };
    expect(uploaded.image_key).toMatch(
      /^products\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/,
    );

    // Verify MinIO serves the uploaded object directly
    const minioFetch = await fetch(uploaded.image_url);
    expect(minioFetch.status).toBe(200);

    // Spoofed SVG with image/png mime must be rejected with 400 INVALID_IMAGE_FILE
    const svgForm = new FormData();
    svgForm.append(
      'file',
      new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], {
        type: 'image/png',
      }),
      'evil.png',
    );
    const svgRes = await fetch(`${baseUrl}/api/v1/admin/products/${created.id}/image`, {
      method: 'POST',
      headers: { cookie: adminCookie },
      body: svgForm,
    });
    expect(svgRes.status).toBe(400);
    const svgErr = (await svgRes.json()) as { error: { code: string } };
    expect(svgErr.error.code).toBe('INVALID_IMAGE_FILE');

    // Oversized > 2MB payload must be rejected with 400 INVALID_IMAGE_FILE
    const hugeBuf = Buffer.alloc(2 * 1024 * 1024 + 512, 0x00);
    pngBytes.copy(hugeBuf, 0);
    const hugeForm = new FormData();
    hugeForm.append('file', new Blob([hugeBuf], { type: 'image/png' }), 'huge.png');
    const hugeRes = await fetch(`${baseUrl}/api/v1/admin/products/${created.id}/image`, {
      method: 'POST',
      headers: { cookie: adminCookie },
      body: hugeForm,
    });
    expect(hugeRes.status).toBe(400);
    const hugeErr = (await hugeRes.json()) as { error: { code: string } };
    expect(hugeErr.error.code).toBe('INVALID_IMAGE_FILE');

    // Audit log recorded PRODUCT_IMAGE_UPDATED
    const auditRes = await fetch(`${baseUrl}/api/v1/admin/products/${created.id}/audit`, {
      headers: { cookie: adminCookie },
    });
    const logs = (await auditRes.json()) as ProductAuditLogDto[];
    expect(logs.some((l) => l.action === 'PRODUCT_IMAGE_UPDATED')).toBe(true);
  });

  it('PATCH /api/v1/cashier/products/:productId/availability allows CASHIER toggle + audit, while blocking CASHIER on /admin/* with 403', async () => {
    const cappuccinoId = '22222222-2222-4222-8222-222222222201';
    const toggleOff = await fetch(
      `${baseUrl}/api/v1/cashier/products/${cappuccinoId}/availability`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: cashierCookie },
        body: JSON.stringify({ is_available: false }),
      },
    );
    expect(toggleOff.status).toBe(200);
    const toggledProduct = (await toggleOff.json()) as ProductDto;
    expect(toggledProduct.is_available).toBe(false);

    // Toggle back on
    const toggleOn = await fetch(
      `${baseUrl}/api/v1/cashier/products/${cappuccinoId}/availability`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: cashierCookie },
        body: JSON.stringify({ is_available: true }),
      },
    );
    expect(toggleOn.status).toBe(200);

    // Cashier blocked on admin products & tables
    const cashierProducts = await fetch(`${baseUrl}/api/v1/admin/products`, {
      headers: { cookie: cashierCookie },
    });
    expect(cashierProducts.status).toBe(403);

    const cashierTables = await fetch(`${baseUrl}/api/v1/admin/tables`, {
      headers: { cookie: cashierCookie },
    });
    expect(cashierTables.status).toBe(403);

    // Unauthenticated requests return 401
    const unauthProducts = await fetch(`${baseUrl}/api/v1/admin/products`);
    expect(unauthProducts.status).toBe(401);

    const unauthCashier = await fetch(
      `${baseUrl}/api/v1/cashier/products/${cappuccinoId}/availability`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ is_available: false }),
      },
    );
    expect(unauthCashier.status).toBe(401);

    // Admin inspects audit log for CASHIER action (most recent toggleOn is index 0, toggleOff is index 1)
    const auditRes = await fetch(`${baseUrl}/api/v1/admin/products/${cappuccinoId}/audit`, {
      headers: { cookie: adminCookie },
    });
    expect(auditRes.status).toBe(200);
    const logs = (await auditRes.json()) as ProductAuditLogDto[];
    const cashierToggleOff = logs.find(
      (l) =>
        l.action === 'PRODUCT_AVAILABILITY_TOGGLED' &&
        l.actor_role === 'CASHIER' &&
        l.after_snapshot_json?.is_available === false,
    );
    assert.ok(cashierToggleOff, 'Expected CASHIER PRODUCT_AVAILABILITY_TOGGLED (false) audit entry');
    expect(cashierToggleOff.before_snapshot_json).toMatchObject({ is_available: true });
    expect(cashierToggleOff.after_snapshot_json).toMatchObject({ is_available: false });

    const cashierToggleOn = logs.find(
      (l) =>
        l.action === 'PRODUCT_AVAILABILITY_TOGGLED' &&
        l.actor_role === 'CASHIER' &&
        l.after_snapshot_json?.is_available === true,
    );
    assert.ok(cashierToggleOn, 'Expected CASHIER PRODUCT_AVAILABILITY_TOGGLED (true) audit entry');
    expect(cashierToggleOn.before_snapshot_json).toMatchObject({ is_available: false });
    expect(cashierToggleOn.after_snapshot_json).toMatchObject({ is_available: true });
  });

  it('GET/POST/PUT/PATCH /api/v1/admin/tables returns T01-T20 and universal_qr_url ending in /menu', async () => {
    const listRes = await fetch(`${baseUrl}/api/v1/admin/tables`, {
      headers: {
        cookie: adminCookie,
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'cafe.starsglu.id',
      },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      tables: TableDto[];
      universal_qr_url: string;
      universal_qr_target: string;
    };
    const expectedDefaultQrUrl = resolveExpectedDefaultUniversalQrUrl('https', 'cafe.starsglu.id');
    expect(listBody.universal_qr_url).toBe(expectedDefaultQrUrl);
    expect(listBody.universal_qr_target).toBe(expectedDefaultQrUrl);
    expect(listBody.tables.some((t) => t.table_code === 'T01')).toBe(true);
    expect(listBody.tables.some((t) => t.table_code === 'T20')).toBe(true);
    expect(
      listBody.tables.some((t) => t.table_code === 'COUNTER' || t.table_code === 'TAKE_AWAY'),
    ).toBe(false);
    const t01Entry = listBody.tables.find((t) => t.table_code === 'T01');
    expect(t01Entry?.qr_target).toBe(buildPerTableQrUrl(expectedDefaultQrUrl, 'T01'));

    // PUBLIC_APP_URL overrides request host headers when configured
    const prevPublicAppUrl = process.env.PUBLIC_APP_URL;
    process.env.PUBLIC_APP_URL = 'https://qr.starsglu.id/';
    try {
      const envListRes = await fetch(`${baseUrl}/api/v1/admin/tables`, {
        headers: { cookie: adminCookie },
      });
      expect(envListRes.status).toBe(200);
      const envListBody = (await envListRes.json()) as {
        universal_qr_url: string;
      };
      expect(envListBody.universal_qr_url).toBe('https://qr.starsglu.id/menu');
    } finally {
      if (prevPublicAppUrl === undefined) {
        delete process.env.PUBLIC_APP_URL;
      } else {
        process.env.PUBLIC_APP_URL = prevPublicAppUrl;
      }
    }

    const testCode = `T${String(Math.floor(Math.random() * 70) + 21)}`;
    const createRes = await fetch(`${baseUrl}/api/v1/admin/tables`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ table_code: testCode.toLowerCase(), is_active: true }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as TableDto;
    createdTableIds.push(created.id);
    expect(created.table_code).toBe(testCode);
    expect(created.qr_target).toMatch(new RegExp(`/menu\\?table=${testCode}$`));

    // Duplicate table returns 409 TABLE_EXISTS
    const dupRes = await fetch(`${baseUrl}/api/v1/admin/tables`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ table_code: testCode, is_active: true }),
    });
    expect(dupRes.status).toBe(409);

    // Invalid table code returns 400 INVALID_TABLE_CODE
    const badRes = await fetch(`${baseUrl}/api/v1/admin/tables`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ table_code: 'INVALID TABLE!' }),
    });
    expect(badRes.status).toBe(400);

    const patchRes = await fetch(`${baseUrl}/api/v1/admin/tables/${created.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ is_active: false }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as TableDto;
    expect(patched.is_active).toBe(false);

    const renamedCode = `${testCode}A`;
    const putRes = await fetch(`${baseUrl}/api/v1/admin/tables/${created.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ table_code: renamedCode, is_active: true }),
    });
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as TableDto;
    expect(putBody.table_code).toBe(renamedCode);
    expect(putBody.is_active).toBe(true);

    // Unused table (0 historical orders) can be permanently deleted
    const deleteUnusedRes = await fetch(`${baseUrl}/api/v1/admin/tables/${created.id}`, {
      method: 'DELETE',
      headers: { cookie: adminCookie },
    });
    expect(deleteUnusedRes.status).toBe(200);
    const deletedBody = (await deleteUnusedRes.json()) as {
      deleted: boolean;
      id: string;
      table_code: string;
    };
    expect(deletedBody).toEqual({
      deleted: true,
      id: created.id,
      table_code: renamedCode,
    });

    // Item #21: Table referenced by historical orders can still be deleted cleanly without altering historical orders
    const t01 = listBody.tables.find((t) => t.table_code === 'T01');
    assert.ok(t01, 'Expected T01 in tables');
    const deleteUsedRes = await fetch(`${baseUrl}/api/v1/admin/tables/${t01.id}`, {
      method: 'DELETE',
      headers: { cookie: adminCookie },
    });
    expect(deleteUsedRes.status).toBe(200);
    const usedDeleted = (await deleteUsedRes.json()) as {
      deleted: boolean;
      id: string;
      table_code: string;
    };
    expect(usedDeleted).toEqual({
      deleted: true,
      id: t01.id,
      table_code: 'T01',
    });

    // Historical seeded order retains its T01 snapshot
    const t01OrderRes = await pool.query<{ table_code: string }>(
      `SELECT table_code FROM orders WHERE id = '88888888-8888-4888-8888-888888888801'`,
    );
    expect(t01OrderRes.rows[0]?.table_code).toBe('T01');

    // Re-create T01 with its deterministic seed ID so remaining suites keep T01 active
    await pool.query(
      `INSERT INTO cafe_tables (id, table_code, label, is_active) VALUES ($1, 'T01', 'Window Seat 01', TRUE) ON CONFLICT (table_code) DO NOTHING`,
      [t01.id],
    );

    // System destination COUNTER cannot be deleted (excluded from Tables & QR listing, still protected in DB)
    const counterRes = await pool.query<{ id: string }>(
      `SELECT id FROM cafe_tables WHERE table_code = 'COUNTER'`,
    );
    const counter = counterRes.rows[0];
    assert.ok(counter, 'Expected COUNTER in cafe_tables');
    const deleteCounterRes = await fetch(`${baseUrl}/api/v1/admin/tables/${counter.id}`, {
      method: 'DELETE',
      headers: { cookie: adminCookie },
    });
    expect(deleteCounterRes.status).toBe(409);
  });

  it('rejects creating a product with blank option group name or empty option choices', async () => {
    const menuRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      headers: { cookie: adminCookie },
    });
    const menuData = (await menuRes.json()) as { categories: CategoryDto[] };
    const categoryId = menuData.categories[0]!.id;

    const blankGroupRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        category_id: categoryId,
        name: 'Invalid Blank Group Product',
        description: 'Should fail validation',
        price_idr: 25000,
        is_available: true,
        option_groups: [
          {
            name: '   ',
            selection_type: 'SINGLE',
            is_required: true,
            options: [{ name: 'Hot', price_delta_idr: 0, is_available: true }],
          },
        ],
      }),
    });
    expect(blankGroupRes.status).toBe(400);

    const emptyOptionsRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        category_id: categoryId,
        name: 'Invalid Empty Choices Product',
        description: 'Should fail validation',
        price_idr: 25000,
        is_available: true,
        option_groups: [
          {
            name: 'Sweetness',
            selection_type: 'SINGLE',
            is_required: true,
            options: [],
          },
        ],
      }),
    });
    expect(emptyOptionsRes.status).toBe(400);
  });

  it('saves, normalizes, and resets editable Universal QR target URL and table labels (Batch 2.5J #12 & #13)', async () => {
    // Seeded catalog has 12+ products & labeled tables T01..T12
    const menuRes = await fetch(`${baseUrl}/api/v1/menu`);
    expect(menuRes.status).toBe(200);
    const menuBody = (await menuRes.json()) as MenuResponse;
    expect(menuBody.products.length).toBeGreaterThanOrEqual(12);

    // CASHIER cannot update universal QR target URL
    const cashierAttempt = await fetch(`${baseUrl}/api/v1/admin/tables/universal-qr`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: cashierCookie },
      body: JSON.stringify({ qr_base_url: 'https://cafe.starsglu.com/menu' }),
    });
    expect(cashierAttempt.status).toBe(403);

    // Invalid URL rejected with 400
    const badUrlRes = await fetch(`${baseUrl}/api/v1/admin/tables/universal-qr`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ qr_base_url: 'ftp://invalid-scheme.local/menu' }),
    });
    expect(badUrlRes.status).toBe(400);

    // Valid URL normalized cleanly (strips ?stale=1, trailing slash) and drives all table QRs
    try {
      const saveUrlRes = await fetch(`${baseUrl}/api/v1/admin/tables/universal-qr`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ qr_base_url: 'https://cafe.starsglu.com/menu/?stale=1' }),
      });
      expect(saveUrlRes.status).toBe(200);
      const savedBody = (await saveUrlRes.json()) as {
        universal_qr_target: string;
        qr_base_url: string | null;
        tables: TableDto[];
      };
      expect(savedBody.universal_qr_target).toBe('https://cafe.starsglu.com/menu');
      expect(savedBody.qr_base_url).toBe('https://cafe.starsglu.com/menu');
      const t04 = savedBody.tables.find((t) => t.table_code === 'T04');
      expect(t04?.qr_target).toBe('https://cafe.starsglu.com/menu?table=T04');

      // Newly created table with label derives its QR directly from saved Universal QR target
      const newCode = `J${Date.now().toString().slice(-5)}`;
      const createLabeledRes = await fetch(`${baseUrl}/api/v1/admin/tables`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({
          table_code: newCode,
          label: 'Balcony Corner',
          is_active: true,
        }),
      });
      expect(createLabeledRes.status).toBe(201);
      const createdLabeled = (await createLabeledRes.json()) as TableDto;
      createdTableIds.push(createdLabeled.id);
      expect(createdLabeled.label).toBe('Balcony Corner');
      expect(createdLabeled.qr_target).toBe(`https://cafe.starsglu.com/menu?table=${newCode}`);

      // Edit table label via PUT /api/v1/admin/tables/:id
      const editLabelRes = await fetch(`${baseUrl}/api/v1/admin/tables/${createdLabeled.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ label: 'VIP Balcony' }),
      });
      expect(editLabelRes.status).toBe(200);
      const editedTable = (await editLabelRes.json()) as TableDto;
      expect(editedTable.label).toBe('VIP Balcony');
    } finally {
      // Reset qr_base_url back to NULL default origin
      const resetRes = await fetch(`${baseUrl}/api/v1/admin/tables/universal-qr`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          cookie: adminCookie,
          'x-forwarded-proto': 'http',
          'x-forwarded-host': '127.0.0.1:5173',
        },
        body: JSON.stringify({ qr_base_url: null }),
      });
      expect(resetRes.status).toBe(200);
      const resetBody = (await resetRes.json()) as {
        universal_qr_target: string;
        qr_base_url: string | null;
      };
      expect(resetBody.qr_base_url).toBeNull();
      expect(resetBody.universal_qr_target).toBe(
        resolveExpectedDefaultUniversalQrUrl('http', '127.0.0.1:5173'),
      );
    }
  });

  it('L-06: rejects unsafe image_url schemes (400 VALIDATION_ERROR) and deletes superseded MinIO object on re-upload', async () => {
    const badCreateRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        category_id: '11111111-1111-4111-8111-111111111101',
        name: `Unsafe URL Product ${Date.now()}`,
        description: 'Should reject javascript:',
        price_idr: 25000,
        image_url: 'javascript:alert(1)',
      }),
    });
    expect(badCreateRes.status).toBe(400);
    expect(((await badCreateRes.json()) as { error: { code: string } }).error.code).toBe(
      'VALIDATION_ERROR',
    );

    const createRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        category_id: '11111111-1111-4111-8111-111111111101',
        name: `MinIO Replace Product ${Date.now()}`,
        description: 'Valid relative image path',
        price_idr: 28000,
        image_url: '/images/signature-latte.svg',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as ProductDto;
    createdProductIds.push(created.id);

    const badUpdateRes = await fetch(`${baseUrl}/api/v1/admin/products/${created.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ image_url: 'data:text/html,<script>alert(1)</script>' }),
    });
    expect(badUpdateRes.status).toBe(400);
    expect(((await badUpdateRes.json()) as { error: { code: string } }).error.code).toBe(
      'VALIDATION_ERROR',
    );

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const form1 = new FormData();
    form1.append('file', new Blob([pngBytes], { type: 'image/png' }), 'first.png');
    const up1Res = await fetch(`${baseUrl}/api/v1/admin/products/${created.id}/image`, {
      method: 'POST',
      headers: { cookie: adminCookie },
      body: form1,
    });
    expect(up1Res.status).toBe(200);
    const up1 = (await up1Res.json()) as { image_key: string; image_url: string };

    const form2 = new FormData();
    form2.append('file', new Blob([pngBytes], { type: 'image/png' }), 'second.png');
    const up2Res = await fetch(`${baseUrl}/api/v1/admin/products/${created.id}/image`, {
      method: 'POST',
      headers: { cookie: adminCookie },
      body: form2,
    });
    expect(up2Res.status).toBe(200);
    const up2 = (await up2Res.json()) as { image_key: string; image_url: string };
    expect(up2.image_key).not.toBe(up1.image_key);

    const oldObjRes = await fetch(up1.image_url);
    expect(oldObjRes.status).toBe(404);

    const newObjRes = await fetch(up2.image_url);
    expect(newObjRes.status).toBe(200);
  });
});
