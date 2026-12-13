import argon2 from 'argon2';
import { afterAll, describe, expect, it } from 'vitest';
import { createPgPool } from '../../src/infra/db.js';
import { runMigrations } from '../../src/infra/migrate.js';
import { seedDatabase } from '../../src/infra/seed.js';

const EXPECTED_TABLES = [
  'staff_users',
  'cafe_tables',
  'categories',
  'products',
  'product_option_groups',
  'product_options',
  'coupons',
  'orders',
  'order_items',
  'invoices',
  'order_audit_logs',
  'product_audit_logs',
  'sales_report_export_logs',
  'store_settings',
  'staff_audit_logs',
] as const;

describe('PostgreSQL schema migration and deterministic seed (US-08)', () => {
  const pool = createPgPool();

  afterAll(async () => {
    await pool.end();
  });

  it('runs 001_init.sql idempotently and creates all 13 domain tables', async () => {
    const firstRun = await runMigrations(pool);
    const secondRun = await runMigrations(pool);

    expect(Array.isArray(firstRun)).toBe(true);
    expect(secondRun).toEqual([]);

    const { rows } = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );

    const tableNames = new Set(rows.map((r) => r.table_name));
    expect(tableNames.has('schema_migrations')).toBe(true);
    for (const table of EXPECTED_TABLES) {
      expect(tableNames.has(table)).toBe(true);
    }

    const migrationRows = await pool.query<{ filename: string }>(
      `SELECT filename FROM schema_migrations WHERE filename IN ('001_init.sql', '002_stage25_delta.sql', '003_staff_audit_logs.sql', '004_batch25f.sql', '005_staff_totp_2fa.sql', '006_staff_full_name_and_audit_fullname.sql') ORDER BY filename`,
    );
    expect(migrationRows.rowCount).toBe(6);

    const auditFullNameColsRes = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND column_name = 'actor_full_name'
         AND table_name IN ('order_audit_logs', 'sales_report_export_logs', 'staff_audit_logs')`,
    );
    expect(auditFullNameColsRes.rowCount).toBe(3);

    const totpColsRes = await pool.query<{ column_name: string }>(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'staff_users'
         AND column_name IN ('totp_secret', 'totp_enabled', 'totp_enrolled_at', 'totp_backup_codes_hash')`,
    );
    expect(totpColsRes.rowCount).toBe(4);

    const settingsRes = await pool.query<{ id: number; service_charge_idr: number }>(
      `SELECT id, service_charge_idr FROM store_settings WHERE id = 1`,
    );
    expect(settingsRes.rows[0]).toEqual({ id: 1, service_charge_idr: 2000 });
  });

  it('enforces integer IDR and quantity CHECK constraints at the database layer', async () => {
    await runMigrations(pool);
    await seedDatabase(pool);

    const categoryResult = await pool.query<{ id: string }>(
      `SELECT id FROM categories LIMIT 1`,
    );
    const categoryId = categoryResult.rows[0]?.id;
    expect(categoryId).toBeDefined();

    await expect(
      pool.query(
        `INSERT INTO products (category_id, name, description, price_idr)
         VALUES ($1, 'Invalid Cheap Coffee', 'Below 1000 IDR', 999)`,
        [categoryId],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO coupons (code, discount_type, discount_value, used_count, starts_at, expires_at)
         VALUES ('NEG_USED', 'FIXED', 5000, -1, NOW(), NOW() + INTERVAL '1 day')`,
      ),
    ).rejects.toThrow();

    const productResult = await pool.query<{ id: string }>(
      `SELECT id FROM products LIMIT 1`,
    );
    const productId = productResult.rows[0]?.id;
    expect(productId).toBeDefined();

    const orderResult = await pool.query<{ id: string }>(
      `INSERT INTO orders (
        slip_code, source, table_code, customer_name,
        order_status, payment_status, payment_method,
        subtotal_idr, discount_idr, taxable_idr, tax_idr,
        pre_rounding_total_idr, rounding_adjustment_idr, final_total_idr,
        expires_at
      ) VALUES (
        'SGC-CHK123', 'CUSTOMER_QR', 'T01', 'Constraint Check',
        'WAITING_PAYMENT', 'UNPAID', 'CASH',
        32000, 0, 32000, 3520,
        35520, 0, 35520,
        NOW() + INTERVAL '30 minutes'
      )
      RETURNING id`,
    );
    const orderId = orderResult.rows[0]?.id;
    expect(orderId).toBeDefined();

    try {
      await expect(
        pool.query(
          `INSERT INTO order_items (
            order_id, product_id, category_name_snapshot, product_name_snapshot,
            unit_base_price_idr, options_snapshot_json, unit_total_idr, quantity, line_subtotal_idr
          ) VALUES (
            $1, $2, 'Coffee', 'Cappuccino Latte',
            32000, '[]'::jsonb, 32000, 21, 672000
          )`,
          [orderId, productId],
        ),
      ).rejects.toThrow();
    } finally {
      await pool.query(`DELETE FROM orders WHERE id = $1`, [orderId]);
    }
  });

  it('seeds tables, staff accounts (Argon2id), catalog matching SVG assets, and coupons idempotently', async () => {
    await runMigrations(pool);
    await seedDatabase(pool);
    await seedDatabase(pool);

    const tablesRes = await pool.query<{ table_code: string; is_active: boolean }>(
      `SELECT table_code, is_active FROM cafe_tables ORDER BY table_code`,
    );
    expect(tablesRes.rowCount).toBe(22);
    const tableCodes = new Set(tablesRes.rows.map((r) => r.table_code));
    expect(tableCodes.has('COUNTER')).toBe(true);
    expect(tableCodes.has('TAKE_AWAY')).toBe(true);
    for (let i = 1; i <= 20; i += 1) {
      expect(tableCodes.has(`T${String(i).padStart(2, '0')}`)).toBe(true);
    }

    const staffRes = await pool.query<{
      username: string;
      role: string;
      status: string;
      password_hash: string;
    }>(
      `SELECT username, role, status, password_hash
       FROM staff_users
       WHERE username IN ('developer', 'admin', 'cashier')`,
    );
    expect(staffRes.rowCount).toBe(3);

    const devRow = staffRes.rows.find((r) => r.username === 'developer');
    const adminRow = staffRes.rows.find((r) => r.username === 'admin');
    const cashierRow = staffRes.rows.find((r) => r.username === 'cashier');

    expect(devRow?.role).toBe('DEVELOPER');
    expect(devRow?.status).toBe('ACTIVE');
    expect(devRow?.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(await argon2.verify(devRow!.password_hash, 'StarsGluDev#2026')).toBe(true);

    expect(adminRow?.role).toBe('ADMIN');
    expect(adminRow?.status).toBe('ACTIVE');
    expect(adminRow?.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(await argon2.verify(adminRow!.password_hash, 'StarsGluAdmin#2026')).toBe(true);

    expect(cashierRow?.role).toBe('CASHIER');
    expect(cashierRow?.status).toBe('ACTIVE');
    expect(cashierRow?.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(await argon2.verify(cashierRow!.password_hash, 'StarsGluCashier#2026')).toBe(true);

    const productsRes = await pool.query<{ name: string; image_url: string }>(
      `SELECT name, image_url FROM products WHERE archived_at IS NULL ORDER BY name`,
    );
    expect(productsRes.rowCount).toBeGreaterThanOrEqual(12);
    expect(productsRes.rows.map((r) => r.image_url)).toEqual(
      expect.arrayContaining([
        '/images/almond-financier.svg',
        '/images/americano.svg',
        '/images/butter-croissant.svg',
        '/images/cappuccino-latte.svg',
        '/images/caramel-macchiato.svg',
        '/images/chocolate-tart.svg',
        '/images/cold-brew-tonic.svg',
        '/images/hojicha-latte.svg',
        '/images/matcha-latte.svg',
        '/images/oat-hazelnut-latte.svg',
        '/images/signature-latte.svg',
        '/images/yuzu-sparkling-tea.svg',
      ]),
    );

    const couponsRes = await pool.query<{ code: string; is_active: boolean }>(
      `SELECT code, is_active FROM coupons WHERE code IN ('STARS20', 'FLASH10', 'PASTRYCOMBO', 'WEEKEND10K') ORDER BY code`,
    );
    expect(couponsRes.rowCount).toBe(4);
    expect(couponsRes.rows.every((c) => c.is_active)).toBe(true);

    const seededOrdersRes = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM orders WHERE id::text LIKE '88888888-8888-4888-8888-8888888888%'`,
    );
    expect(Number(seededOrdersRes.rows[0]?.count ?? '0')).toBe(12);
  });
});
