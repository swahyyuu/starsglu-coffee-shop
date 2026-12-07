import path from 'node:path';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import type { Pool } from 'pg';
import { createPgPool, withTransaction } from './db.js';

const CAT_COFFEE_ID = '11111111-1111-4111-8111-111111111101';
const CAT_NON_COFFEE_ID = '11111111-1111-4111-8111-111111111102';
const CAT_PASTRIES_ID = '11111111-1111-4111-8111-111111111103';

const PROD_CAPPUCCINO_ID = '22222222-2222-4222-8222-222222222201';
const PROD_SIGNATURE_ID = '22222222-2222-4222-8222-222222222202';
const PROD_AMERICANO_ID = '22222222-2222-4222-8222-222222222203';
const PROD_MATCHA_ID = '22222222-2222-4222-8222-222222222204';
const PROD_CROISSANT_ID = '22222222-2222-4222-8222-222222222205';

const COUPON_STARS20_ID = '33333333-3333-4333-8333-333333333301';
const COUPON_FLASH10_ID = '33333333-3333-4333-8333-333333333302';

const STAFF_ADMIN_ID = '44444444-4444-4444-8444-444444444401';
const STAFF_CASHIER_ID = '44444444-4444-4444-8444-444444444402';

interface SeedOption {
  id: string;
  name: string;
  priceDeltaIdr: number;
  displayOrder: number;
}

interface SeedOptionGroup {
  id: string;
  name: string;
  selectionType: 'SINGLE' | 'MULTIPLE';
  isRequired: boolean;
  displayOrder: number;
  options: SeedOption[];
}

interface SeedProduct {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  priceIdr: number;
  imageKey: string;
  imageUrl: string;
  optionGroups: SeedOptionGroup[];
}

function buildBeverageOptionGroups(seedSuffix: string): SeedOptionGroup[] {
  return [
    {
      id: `55555555-5555-4555-8555-${seedSuffix}000001`,
      name: 'Temperature',
      selectionType: 'SINGLE',
      isRequired: true,
      displayOrder: 1,
      options: [
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000101`,
          name: 'Hot',
          priceDeltaIdr: 0,
          displayOrder: 1,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000102`,
          name: 'Iced',
          priceDeltaIdr: 0,
          displayOrder: 2,
        },
      ],
    },
    {
      id: `55555555-5555-4555-8555-${seedSuffix}000002`,
      name: 'Cup Size',
      selectionType: 'SINGLE',
      isRequired: true,
      displayOrder: 2,
      options: [
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000201`,
          name: 'Regular',
          priceDeltaIdr: 0,
          displayOrder: 1,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000202`,
          name: 'Large',
          priceDeltaIdr: 6_000,
          displayOrder: 2,
        },
      ],
    },
    {
      id: `55555555-5555-4555-8555-${seedSuffix}000003`,
      name: 'Sugar Level',
      selectionType: 'SINGLE',
      isRequired: false,
      displayOrder: 3,
      options: [
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000301`,
          name: 'Normal Sugar',
          priceDeltaIdr: 0,
          displayOrder: 1,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000302`,
          name: 'Less Sugar',
          priceDeltaIdr: 0,
          displayOrder: 2,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000303`,
          name: 'No Sugar',
          priceDeltaIdr: 0,
          displayOrder: 3,
        },
      ],
    },
    {
      id: `55555555-5555-4555-8555-${seedSuffix}000004`,
      name: 'Ice Level',
      selectionType: 'SINGLE',
      isRequired: false,
      displayOrder: 4,
      options: [
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000401`,
          name: 'Normal Ice',
          priceDeltaIdr: 0,
          displayOrder: 1,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000402`,
          name: 'Less Ice',
          priceDeltaIdr: 0,
          displayOrder: 2,
        },
      ],
    },
    {
      id: `55555555-5555-4555-8555-${seedSuffix}000005`,
      name: 'Add-Ons',
      selectionType: 'MULTIPLE',
      isRequired: false,
      displayOrder: 5,
      options: [
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000501`,
          name: 'Espresso Shot',
          priceDeltaIdr: 5_000,
          displayOrder: 1,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000502`,
          name: 'Oat Milk',
          priceDeltaIdr: 7_000,
          displayOrder: 2,
        },
      ],
    },
  ];
}

const SEED_PRODUCTS: SeedProduct[] = [
  {
    id: PROD_CAPPUCCINO_ID,
    categoryId: CAT_COFFEE_ID,
    name: 'Cappuccino Latte',
    description: 'Double shot house Arabica with silky steamed milk microfoam.',
    priceIdr: 32_000,
    imageKey: 'products/cappuccino-latte.svg',
    imageUrl: '/images/cappuccino-latte.svg',
    optionGroups: buildBeverageOptionGroups('000001'),
  },
  {
    id: PROD_SIGNATURE_ID,
    categoryId: CAT_COFFEE_ID,
    name: 'StarsGlu Signature Latte',
    description: 'Signature palm-caramel espresso shaken with cold textured milk.',
    priceIdr: 30_000,
    imageKey: 'products/signature-latte.svg',
    imageUrl: '/images/signature-latte.svg',
    optionGroups: buildBeverageOptionGroups('000002'),
  },
  {
    id: PROD_AMERICANO_ID,
    categoryId: CAT_COFFEE_ID,
    name: 'Americano',
    description: 'Clean double-ristretto espresso pulled over filtered water.',
    priceIdr: 25_000,
    imageKey: 'products/americano.svg',
    imageUrl: '/images/americano.svg',
    optionGroups: buildBeverageOptionGroups('000003'),
  },
  {
    id: PROD_MATCHA_ID,
    categoryId: CAT_NON_COFFEE_ID,
    name: 'Matcha Latte',
    description: 'Ceremonial Uji matcha whisked fresh with creamy milk.',
    priceIdr: 34_000,
    imageKey: 'products/matcha-latte.svg',
    imageUrl: '/images/matcha-latte.svg',
    optionGroups: buildBeverageOptionGroups('000004'),
  },
  {
    id: PROD_CROISSANT_ID,
    categoryId: CAT_PASTRIES_ID,
    name: 'Butter Croissant',
    description: 'Flaky French-butter laminated pastry baked every morning.',
    priceIdr: 24_000,
    imageKey: 'products/butter-croissant.svg',
    imageUrl: '/images/butter-croissant.svg',
    optionGroups: [
      {
        id: '55555555-5555-4555-8555-000005000001',
        name: 'Serving',
        selectionType: 'SINGLE',
        isRequired: false,
        displayOrder: 1,
        options: [
          {
            id: '66666666-6666-4666-8666-000005000101',
            name: 'Warmed',
            priceDeltaIdr: 0,
            displayOrder: 1,
          },
          {
            id: '66666666-6666-4666-8666-000005000102',
            name: 'Room Temperature',
            priceDeltaIdr: 0,
            displayOrder: 2,
          },
        ],
      },
    ],
  },
];

export async function seedDatabase(pool: Pool): Promise<void> {
  const [adminHash, cashierHash] = await Promise.all([
    argon2.hash('StarsGluAdmin#2026', { type: argon2.argon2id }),
    argon2.hash('StarsGluCashier#2026', { type: argon2.argon2id }),
  ]);

  await withTransaction(pool, async (client) => {
    // 1. Seed default ACTIVE staff accounts
    await client.query(
      `INSERT INTO staff_users (
         id, username, email, phone_number, full_name, role, password_hash, status, email_verified_at
       ) VALUES
         ($1, 'admin', 'admin@starsglu.id', '081234567890', 'Sari Admin', 'ADMIN', $2, 'ACTIVE', NOW()),
         ($3, 'cashier', 'cashier@starsglu.id', '081298765432', 'Rina Cashier', 'CASHIER', $4, 'ACTIVE', NOW())
       ON CONFLICT (username) DO NOTHING`,
      [STAFF_ADMIN_ID, adminHash, STAFF_CASHIER_ID, cashierHash],
    );

    // 2. Seed tables T01-T20 + COUNTER
    for (let i = 1; i <= 20; i += 1) {
      const code = `T${String(i).padStart(2, '0')}`;
      const id = `77777777-7777-4777-8777-${String(i).padStart(12, '0')}`;
      await client.query(
        `INSERT INTO cafe_tables (id, table_code, is_active)
         VALUES ($1, $2, TRUE)
         ON CONFLICT (table_code) DO NOTHING`,
        [id, code],
      );
    }
    await client.query(
      `INSERT INTO cafe_tables (id, table_code, is_active)
       VALUES ('77777777-7777-4777-8777-000000000099', 'COUNTER', TRUE)
       ON CONFLICT (table_code) DO NOTHING`,
    );

    // 3. Seed categories
    await client.query(
      `INSERT INTO categories (id, name, slug, display_order, is_active)
       VALUES
         ($1, 'Coffee', 'coffee', 1, TRUE),
         ($2, 'Non-Coffee', 'non-coffee', 2, TRUE),
         ($3, 'Pastries', 'pastries', 3, TRUE)
       ON CONFLICT (name) DO NOTHING`,
      [CAT_COFFEE_ID, CAT_NON_COFFEE_ID, CAT_PASTRIES_ID],
    );

    // 4. Seed products, option groups, and options
    for (const product of SEED_PRODUCTS) {
      await client.query(
        `INSERT INTO products (
           id, category_id, name, description, price_idr, image_key, image_url, is_available
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          product.id,
          product.categoryId,
          product.name,
          product.description,
          product.priceIdr,
          product.imageKey,
          product.imageUrl,
        ],
      );

      for (const group of product.optionGroups) {
        await client.query(
          `INSERT INTO product_option_groups (
             id, product_id, name, selection_type, is_required, display_order
           ) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [
            group.id,
            product.id,
            group.name,
            group.selectionType,
            group.isRequired,
            group.displayOrder,
          ],
        );

        for (const option of group.options) {
          await client.query(
            `INSERT INTO product_options (
               id, group_id, name, price_delta_idr, is_available, display_order
             ) VALUES ($1, $2, $3, $4, TRUE, $5)
             ON CONFLICT (id) DO NOTHING`,
            [option.id, group.id, option.name, option.priceDeltaIdr, option.displayOrder],
          );
        }
      }
    }

    // 5. Seed sample coupons
    await client.query(
      `INSERT INTO coupons (
         id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
         max_uses, used_count, starts_at, expires_at, is_active
       ) VALUES
         ($1, 'STARS20', 'PERCENT', 20, 50000, NULL, 100, 0, '2026-01-01T00:00:00Z', '2027-12-31T23:59:59Z', TRUE),
         ($2, 'FLASH10', 'FIXED', 10000, 0, NULL, 1, 0, '2026-01-01T00:00:00Z', '2027-12-31T23:59:59Z', TRUE)
       ON CONFLICT (code) DO NOTHING`,
      [COUPON_STARS20_ID, COUPON_FLASH10_ID],
    );
  });
}

const isMain =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]!) === fileURLToPath(import.meta.url);

if (isMain) {
  const pool = createPgPool();
  try {
    await seedDatabase(pool);
    console.log('Seed completed successfully.');
  } finally {
    await pool.end();
  }
}
