import path from 'node:path';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import type { Pool } from 'pg';
import {
  calculateCouponDiscountIdr,
  calculateOrderTotals,
  DEFAULT_SERVICE_CHARGE_IDR,
  formatWibDateKey,
  type OrderItemOptionSnapshot,
  type OrderSource,
  type OrderStatus,
  type PaymentMethod,
} from '@starsglu/contracts';
import { createPgPool, withTransaction } from './db.js';

const CAT_COFFEE_ID = '11111111-1111-4111-8111-111111111101';
const CAT_NON_COFFEE_ID = '11111111-1111-4111-8111-111111111102';
const CAT_PASTRIES_ID = '11111111-1111-4111-8111-111111111103';

const PROD_CAPPUCCINO_ID = '22222222-2222-4222-8222-222222222201';
const PROD_SIGNATURE_ID = '22222222-2222-4222-8222-222222222202';
const PROD_AMERICANO_ID = '22222222-2222-4222-8222-222222222203';
const PROD_MATCHA_ID = '22222222-2222-4222-8222-222222222204';
const PROD_CROISSANT_ID = '22222222-2222-4222-8222-222222222205';
const PROD_CARAMEL_MACCHIATO_ID = '22222222-2222-4222-8222-222222222206';
const PROD_COLD_BREW_TONIC_ID = '22222222-2222-4222-8222-222222222207';
const PROD_HOJICHA_ID = '22222222-2222-4222-8222-222222222208';
const PROD_CHOC_TART_ID = '22222222-2222-4222-8222-222222222209';
const PROD_ALMOND_FINANCIER_ID = '22222222-2222-4222-8222-222222222210';
const PROD_OAT_HAZELNUT_ID = '22222222-2222-4222-8222-222222222211';
const PROD_YUZU_TEA_ID = '22222222-2222-4222-8222-222222222212';

const TABLE_LABELS: Record<string, string> = {
  T01: 'Window Seat 01',
  T02: 'Window Seat 02',
  T03: 'Bar Counter 01',
  T04: 'Bar Counter 02',
  T05: 'Cozy Corner 01',
  T06: 'Cozy Corner 02',
  T07: 'Lounge Sofa 01',
  T08: 'Lounge Sofa 02',
  T09: 'Garden Patio 01',
  T10: 'Garden Patio 02',
  T11: 'Study Nook 01',
  T12: 'Study Nook 02',
};

const COUPON_STARS20_ID = '33333333-3333-4333-8333-333333333301';
const COUPON_FLASH10_ID = '33333333-3333-4333-8333-333333333302';
const COUPON_PASTRYCOMBO_ID = '33333333-3333-4333-8333-333333333303';
const COUPON_WEEKEND10K_ID = '33333333-3333-4333-8333-333333333304';

const STAFF_DEV_ID = '44444444-4444-4444-8444-444444444400';
const STAFF_ADMIN_ID = '44444444-4444-4444-8444-444444444401';
const STAFF_CASHIER_ID = '44444444-4444-4444-8444-444444444402';

const STAFF_DEV_FULL_NAME = 'Raka Pratama';
const STAFF_ADMIN_FULL_NAME = 'Sari Wulandari';
const STAFF_CASHIER_FULL_NAME = 'Rina Kusuma';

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
  categoryName: string;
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

function buildPastryOptionGroups(seedSuffix: string): SeedOptionGroup[] {
  return [
    {
      id: `55555555-5555-4555-8555-${seedSuffix}000001`,
      name: 'Serving',
      selectionType: 'SINGLE',
      isRequired: false,
      displayOrder: 1,
      options: [
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000101`,
          name: 'Warmed',
          priceDeltaIdr: 0,
          displayOrder: 1,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000102`,
          name: 'Room Temperature',
          priceDeltaIdr: 0,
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
    categoryName: 'Coffee',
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
    categoryName: 'Coffee',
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
    categoryName: 'Coffee',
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
    categoryName: 'Non-Coffee',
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
    categoryName: 'Pastries',
    name: 'Butter Croissant',
    description: 'Flaky French-butter laminated pastry baked every morning.',
    priceIdr: 24_000,
    imageKey: 'products/butter-croissant.svg',
    imageUrl: '/images/butter-croissant.svg',
    optionGroups: buildPastryOptionGroups('000005'),
  },
  {
    id: PROD_CARAMEL_MACCHIATO_ID,
    categoryId: CAT_COFFEE_ID,
    categoryName: 'Coffee',
    name: 'Caramel Macchiato',
    description: 'Velvety vanilla milk layered with espresso and house salted caramel.',
    priceIdr: 36_000,
    imageKey: 'products/caramel-macchiato.svg',
    imageUrl: '/images/caramel-macchiato.svg',
    optionGroups: buildBeverageOptionGroups('000006'),
  },
  {
    id: PROD_COLD_BREW_TONIC_ID,
    categoryId: CAT_COFFEE_ID,
    categoryName: 'Coffee',
    name: 'Cold Brew Tonic',
    description: '18-hour single-origin cold brew poured over botanical tonic and citrus.',
    priceIdr: 33_000,
    imageKey: 'products/cold-brew-tonic.svg',
    imageUrl: '/images/cold-brew-tonic.svg',
    optionGroups: buildBeverageOptionGroups('000007'),
  },
  {
    id: PROD_HOJICHA_ID,
    categoryId: CAT_NON_COFFEE_ID,
    categoryName: 'Non-Coffee',
    name: 'Hojicha Latte',
    description: 'Slow-roasted Kyoto green tea whisked with silky steamed milk.',
    priceIdr: 35_000,
    imageKey: 'products/hojicha-latte.svg',
    imageUrl: '/images/hojicha-latte.svg',
    optionGroups: buildBeverageOptionGroups('000008'),
  },
  {
    id: PROD_CHOC_TART_ID,
    categoryId: CAT_PASTRIES_ID,
    categoryName: 'Pastries',
    name: 'Artisan Chocolate Tart',
    description: 'Crisp cacao shell filled with rich 70% dark chocolate ganache.',
    priceIdr: 28_000,
    imageKey: 'products/chocolate-tart.svg',
    imageUrl: '/images/chocolate-tart.svg',
    optionGroups: buildPastryOptionGroups('000009'),
  },
  {
    id: PROD_ALMOND_FINANCIER_ID,
    categoryId: CAT_PASTRIES_ID,
    categoryName: 'Pastries',
    name: 'Almond Financier',
    description: 'Brown-butter almond tea cake topped with toasted almond flakes.',
    priceIdr: 22_000,
    imageKey: 'products/almond-financier.svg',
    imageUrl: '/images/almond-financier.svg',
    optionGroups: buildPastryOptionGroups('000010'),
  },
  {
    id: PROD_OAT_HAZELNUT_ID,
    categoryId: CAT_COFFEE_ID,
    categoryName: 'Coffee',
    name: 'Iced Oat Hazelnut Latte',
    description: 'Roasted Piedmont hazelnut espresso poured over creamy barista oat milk.',
    priceIdr: 38_000,
    imageKey: 'products/oat-hazelnut-latte.svg',
    imageUrl: '/images/oat-hazelnut-latte.svg',
    optionGroups: buildBeverageOptionGroups('000011'),
  },
  {
    id: PROD_YUZU_TEA_ID,
    categoryId: CAT_NON_COFFEE_ID,
    categoryName: 'Non-Coffee',
    name: 'Yuzu Sparkling Tea',
    description: 'Fragrant Japanese yuzu citrus layered over chilled jasmine green tea.',
    priceIdr: 31_000,
    imageKey: 'products/yuzu-sparkling-tea.svg',
    imageUrl: '/images/yuzu-sparkling-tea.svg',
    optionGroups: buildBeverageOptionGroups('000012'),
  },
];

interface SeedOrderItemSpec {
  id: string;
  productId: string;
  quantity: number;
  options: OrderItemOptionSnapshot[];
  optionalRequest: string | null;
}

interface SeedOrderSpec {
  id: string;
  orderCode: string; // unified SGC-XXXXXX (slip_code = receipt_lookup_code)
  invoiceId: string | null;
  invoiceSuffix: string | null;
  source: OrderSource;
  tableCode: string;
  customerName: string;
  orderStatus: OrderStatus;
  paymentMethod: PaymentMethod;
  applyCashRounding: boolean;
  cancelReason?: string | null;
  couponId: string | null;
  couponCode: string | null;
  couponDiscountType: 'PERCENT' | 'FIXED' | null;
  couponDiscountValue: number;
  couponMinSubtotal: number;
  cashReceivedIdr: number | null;
  paymentReference: string | null;
  createdAtIso: string;
  expiresAtIso: string;
  items: SeedOrderItemSpec[];
}

function buildSeedOrders(): SeedOrderSpec[] {
  const now = Date.now();
  const isoAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const isoAhead = (hours: number) => new Date(now + hours * 3_600_000).toISOString();

  // Historical dates strictly before 2026-12-06 so Stage 2 WIB boundary tests (2026-12-06 / 2026-12-07) stay isolated
  return [
    {
      id: '88888888-8888-4888-8888-888888888801',
      orderCode: 'SGC-SEED23',
      invoiceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
      invoiceSuffix: 'SD2345',
      source: 'CUSTOMER_QR',
      tableCode: 'T01',
      customerName: 'Budi Santoso',
      orderStatus: 'COMPLETED',
      paymentMethod: 'QR',
      applyCashRounding: false,
      couponId: null,
      couponCode: null,
      couponDiscountType: null,
      couponDiscountValue: 0,
      couponMinSubtotal: 0,
      cashReceivedIdr: null,
      paymentReference: 'QRIS-SEED-01',
      createdAtIso: '2026-12-02T03:15:00Z',
      expiresAtIso: '2026-12-02T03:45:00Z',
      items: [
        {
          id: '99999999-9999-4999-8999-999999999901',
          productId: PROD_CAPPUCCINO_ID,
          quantity: 1,
          options: [
            {
              group_name: 'Temperature',
              option_id: '66666666-6666-4666-8666-000001000102',
              option_name: 'Iced',
              price_delta_idr: 0,
            },
            {
              group_name: 'Cup Size',
              option_id: '66666666-6666-4666-8666-000001000202',
              option_name: 'Large',
              price_delta_idr: 6_000,
            },
          ],
          optionalRequest: 'Less ice, oat milk',
        },
        {
          id: '99999999-9999-4999-8999-999999999902',
          productId: PROD_CROISSANT_ID,
          quantity: 1,
          options: [
            {
              group_name: 'Serving',
              option_id: '66666666-6666-4666-8666-000005000101',
              option_name: 'Warmed',
              price_delta_idr: 0,
            },
          ],
          optionalRequest: 'Warm up croissant',
        },
      ],
    },
    {
      id: '88888888-8888-4888-8888-888888888802',
      orderCode: 'SGC-SEED34',
      invoiceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02',
      invoiceSuffix: 'SD3456',
      source: 'CUSTOMER_QR',
      tableCode: 'T04',
      customerName: 'Nadia Putri',
      orderStatus: 'COMPLETED',
      paymentMethod: 'CASH',
      applyCashRounding: true,
      couponId: COUPON_STARS20_ID,
      couponCode: 'STARS20',
      couponDiscountType: 'PERCENT',
      couponDiscountValue: 20,
      couponMinSubtotal: 50_000,
      cashReceivedIdr: 100_000,
      paymentReference: null,
      createdAtIso: '2026-12-03T06:40:00Z',
      expiresAtIso: '2026-12-03T07:10:00Z',
      items: [
        {
          id: '99999999-9999-4999-8999-999999999903',
          productId: PROD_CARAMEL_MACCHIATO_ID,
          quantity: 2,
          options: [
            {
              group_name: 'Temperature',
              option_id: '66666666-6666-4666-8666-000006000101',
              option_name: 'Hot',
              price_delta_idr: 0,
            },
          ],
          optionalRequest: 'Extra hot, separate sugar',
        },
      ],
    },
    {
      id: '88888888-8888-4888-8888-888888888803',
      orderCode: 'SGC-SEED45',
      invoiceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03',
      invoiceSuffix: 'SD4567',
      source: 'CASHIER_WALK_IN',
      tableCode: 'TAKE_AWAY',
      customerName: 'Dimas Pratama',
      orderStatus: 'COMPLETED',
      paymentMethod: 'QR',
      applyCashRounding: false,
      couponId: null,
      couponCode: null,
      couponDiscountType: null,
      couponDiscountValue: 0,
      couponMinSubtotal: 0,
      cashReceivedIdr: null,
      paymentReference: 'QRIS-SEED-03',
      createdAtIso: '2026-12-04T08:10:00Z',
      expiresAtIso: '2026-12-04T08:40:00Z',
      items: [
        {
          id: '99999999-9999-4999-8999-999999999904',
          productId: PROD_COLD_BREW_TONIC_ID,
          quantity: 1,
          options: [],
          optionalRequest: 'Less ice, slice of orange',
        },
        {
          id: '99999999-9999-4999-8999-999999999905',
          productId: PROD_CHOC_TART_ID,
          quantity: 1,
          options: [],
          optionalRequest: null,
        },
      ],
    },
    {
      id: '88888888-8888-4888-8888-888888888804',
      orderCode: 'SGC-SEED56',
      invoiceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa04',
      invoiceSuffix: 'SD5678',
      source: 'CASHIER_WALK_IN',
      tableCode: 'COUNTER',
      customerName: 'Ayu Lestari',
      orderStatus: 'COMPLETED',
      paymentMethod: 'CASH',
      applyCashRounding: true,
      couponId: null,
      couponCode: null,
      couponDiscountType: null,
      couponDiscountValue: 0,
      couponMinSubtotal: 0,
      cashReceivedIdr: 100_000,
      paymentReference: null,
      createdAtIso: '2026-12-05T04:20:00Z',
      expiresAtIso: '2026-12-05T04:50:00Z',
      items: [
        {
          id: '99999999-9999-4999-8999-999999999906',
          productId: PROD_HOJICHA_ID,
          quantity: 1,
          options: [],
          optionalRequest: 'Less sugar',
        },
        {
          id: '99999999-9999-4999-8999-999999999907',
          productId: PROD_ALMOND_FINANCIER_ID,
          quantity: 1,
          options: [],
          optionalRequest: 'Warm up croissant',
        },
      ],
    },
    {
      id: '88888888-8888-4888-8888-888888888805',
      orderCode: 'SGC-SEED67',
      invoiceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa05',
      invoiceSuffix: 'SD6789',
      source: 'CUSTOMER_QR',
      tableCode: 'T08',
      customerName: 'Fajar Hidayat',
      orderStatus: 'COMPLETED',
      paymentMethod: 'CASH',
      applyCashRounding: false,
      couponId: null,
      couponCode: null,
      couponDiscountType: null,
      couponDiscountValue: 0,
      couponMinSubtotal: 0,
      cashReceivedIdr: 50_000,
      paymentReference: null,
      createdAtIso: isoAgo(120),
      expiresAtIso: isoAgo(90),
      items: [
        {
          id: '99999999-9999-4999-8999-999999999908',
          productId: PROD_AMERICANO_ID,
          quantity: 1,
          options: [],
          optionalRequest: 'Extra hot, separate sugar',
        },
      ],
    },
    {
      id: '88888888-8888-4888-8888-888888888806',
      orderCode: 'SGC-SEED78',
      invoiceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa06',
      invoiceSuffix: 'SD7892',
      source: 'CUSTOMER_QR',
      tableCode: 'T03',
      customerName: 'Citra Dewi',
      orderStatus: 'READY',
      paymentMethod: 'CASH',
      applyCashRounding: true,
      couponId: null,
      couponCode: null,
      couponDiscountType: null,
      couponDiscountValue: 0,
      couponMinSubtotal: 0,
      cashReceivedIdr: 100_000,
      paymentReference: null,
      createdAtIso: isoAgo(45),
      expiresAtIso: isoAgo(15),
      items: [
        {
          id: '99999999-9999-4999-8999-999999999909',
          productId: PROD_MATCHA_ID,
          quantity: 1,
          options: [],
          optionalRequest: 'Less ice, oat milk',
        },
        {
          id: '99999999-9999-4999-8999-999999999910',
          productId: PROD_CROISSANT_ID,
          quantity: 1,
          options: [],
          optionalRequest: 'Warm up croissant',
        },
      ],
    },
    {
      id: '88888888-8888-4888-8888-888888888807',
      orderCode: 'SGC-SEED89',
      invoiceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa07',
      invoiceSuffix: 'SD8923',
      source: 'CASHIER_WALK_IN',
      tableCode: 'TAKE_AWAY',
      customerName: 'Hendra Wijaya',
      orderStatus: 'IN_PROGRESS',
      paymentMethod: 'QR',
      applyCashRounding: false,
      couponId: null,
      couponCode: null,
      couponDiscountType: null,
      couponDiscountValue: 0,
      couponMinSubtotal: 0,
      cashReceivedIdr: null,
      paymentReference: 'QRIS-SEED-07',
      createdAtIso: isoAgo(25),
      expiresAtIso: isoAhead(1),
      items: [
        {
          id: '99999999-9999-4999-8999-999999999911',
          productId: PROD_SIGNATURE_ID,
          quantity: 2,
          options: [],
          optionalRequest: 'Separate cup sleeve',
        },
      ],
    },
    {
      id: '88888888-8888-4888-8888-888888888808',
      orderCode: 'SGC-SEED92',
      invoiceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa08',
      invoiceSuffix: 'SD9234',
      source: 'CUSTOMER_QR',
      tableCode: 'T10',
      customerName: 'Siti Rahma',
      orderStatus: 'PAID',
      paymentMethod: 'CASH',
      applyCashRounding: true,
      couponId: null,
      couponCode: null,
      couponDiscountType: null,
      couponDiscountValue: 0,
      couponMinSubtotal: 0,
      cashReceivedIdr: 50_000,
      paymentReference: null,
      createdAtIso: isoAgo(12),
      expiresAtIso: isoAhead(1),
      items: [
        {
          id: '99999999-9999-4999-8999-999999999912',
          productId: PROD_HOJICHA_ID,
          quantity: 1,
          options: [],
          optionalRequest: null,
        },
      ],
    },
    {
      id: '88888888-8888-4888-8888-888888888809',
      orderCode: 'SGC-SEED93',
      invoiceId: null,
      invoiceSuffix: null,
      source: 'CUSTOMER_QR',
      tableCode: 'T06',
      customerName: 'Kevin Tan',
      orderStatus: 'WAITING_PAYMENT',
      paymentMethod: 'CASH',
      applyCashRounding: false,
      couponId: null,
      couponCode: null,
      couponDiscountType: null,
      couponDiscountValue: 0,
      couponMinSubtotal: 0,
      cashReceivedIdr: null,
      paymentReference: null,
      createdAtIso: isoAgo(5),
      expiresAtIso: isoAhead(24),
      items: [
        {
          id: '99999999-9999-4999-8999-999999999913',
          productId: PROD_OAT_HAZELNUT_ID,
          quantity: 1,
          options: [],
          optionalRequest: 'Less ice, oat milk',
        },
        {
          id: '99999999-9999-4999-8999-999999999917',
          productId: PROD_CAPPUCCINO_ID,
          quantity: 1,
          options: [],
          optionalRequest: 'Extra hot, separate sugar',
        },
      ],
    },
    {
      id: '88888888-8888-4888-8888-888888888810',
      orderCode: 'SGC-SEED94',
      invoiceId: null,
      invoiceSuffix: null,
      source: 'CASHIER_WALK_IN',
      tableCode: 'TAKE_AWAY',
      customerName: 'Rani Oktaviani',
      orderStatus: 'WAITING_PAYMENT',
      paymentMethod: 'QR',
      applyCashRounding: false,
      couponId: null,
      couponCode: null,
      couponDiscountType: null,
      couponDiscountValue: 0,
      couponMinSubtotal: 0,
      cashReceivedIdr: null,
      paymentReference: null,
      createdAtIso: isoAgo(3),
      expiresAtIso: isoAhead(24),
      items: [
        {
          id: '99999999-9999-4999-8999-999999999914',
          productId: PROD_CHOC_TART_ID,
          quantity: 1,
          options: [],
          optionalRequest: null,
        },
        {
          id: '99999999-9999-4999-8999-999999999915',
          productId: PROD_YUZU_TEA_ID,
          quantity: 1,
          options: [],
          optionalRequest: 'Less ice',
        },
      ],
    },
    {
      id: '88888888-8888-4888-8888-888888888811',
      orderCode: 'SGC-SEED95',
      invoiceId: null,
      invoiceSuffix: null,
      source: 'CUSTOMER_QR',
      tableCode: 'T09',
      customerName: 'Dewi Anggraini',
      orderStatus: 'CANCELLED',
      paymentMethod: 'QR',
      applyCashRounding: false,
      cancelReason: 'AUTO_CANCELLED_UNPAID_30M',
      couponId: null,
      couponCode: null,
      couponDiscountType: null,
      couponDiscountValue: 0,
      couponMinSubtotal: 0,
      cashReceivedIdr: null,
      paymentReference: null,
      createdAtIso: isoAgo(180),
      expiresAtIso: isoAgo(150),
      items: [
        {
          id: '99999999-9999-4999-8999-999999999916',
          productId: PROD_AMERICANO_ID,
          quantity: 1,
          options: [],
          optionalRequest: null,
        },
      ],
    },
    {
      id: '88888888-8888-4888-8888-888888888812',
      orderCode: 'SGC-SEED96',
      invoiceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12',
      invoiceSuffix: 'SD9612',
      source: 'CUSTOMER_QR',
      tableCode: 'T12',
      customerName: 'Andi Saputra',
      orderStatus: 'COMPLETED',
      paymentMethod: 'QR',
      applyCashRounding: false,
      couponId: null,
      couponCode: null,
      couponDiscountType: null,
      couponDiscountValue: 0,
      couponMinSubtotal: 0,
      cashReceivedIdr: null,
      paymentReference: 'QRIS-SEED-12',
      createdAtIso: '2026-12-01T05:30:00Z',
      expiresAtIso: '2026-12-01T06:00:00Z',
      items: [
        {
          id: '99999999-9999-4999-8999-999999999918',
          productId: PROD_OAT_HAZELNUT_ID,
          quantity: 2,
          options: [],
          optionalRequest: 'Less ice, oat milk',
        },
      ],
    },
  ];
}

export async function seedDatabase(pool: Pool): Promise<void> {
  const [devHash, adminHash, cashierHash] = await Promise.all([
    argon2.hash('StarsGluDev#2026', { type: argon2.argon2id }),
    argon2.hash('StarsGluAdmin#2026', { type: argon2.argon2id }),
    argon2.hash('StarsGluCashier#2026', { type: argon2.argon2id }),
  ]);

  const productById = new Map(SEED_PRODUCTS.map((p) => [p.id, p]));
  const seedOrders = buildSeedOrders();

  await withTransaction(pool, async (client) => {
    // 1. Seed default ACTIVE 3-tier RBAC staff accounts (totp_enabled = FALSE on boot for opt-in 2FA via Admin Staff)
    await client.query(
      `INSERT INTO staff_users (
         id, username, email, phone_number, full_name, role, password_hash, status, email_verified_at,
         totp_secret, totp_enabled, totp_enrolled_at, totp_backup_codes_hash
       ) VALUES
         ($1, 'developer', 'developer@starsglu.id', '081200000001', $7, 'DEVELOPER', $2, 'ACTIVE', NOW(), NULL, FALSE, NULL, '[]'::jsonb),
         ($3, 'admin', 'admin@starsglu.id', '081234567890', $8, 'ADMIN', $4, 'ACTIVE', NOW(), NULL, FALSE, NULL, '[]'::jsonb),
         ($5, 'cashier', 'cashier@starsglu.id', '081298765432', $9, 'CASHIER', $6, 'ACTIVE', NOW(), NULL, FALSE, NULL, '[]'::jsonb)
       ON CONFLICT (username) DO UPDATE
       SET full_name = EXCLUDED.full_name,
           totp_secret = NULL,
           totp_enabled = FALSE,
           totp_enrolled_at = NULL,
           totp_backup_codes_hash = '[]'::jsonb`,
      [
        STAFF_DEV_ID,
        devHash,
        STAFF_ADMIN_ID,
        adminHash,
        STAFF_CASHIER_ID,
        cashierHash,
        STAFF_DEV_FULL_NAME,
        STAFF_ADMIN_FULL_NAME,
        STAFF_CASHIER_FULL_NAME,
      ],
    );

    // 2. Seed tables T01-T20 (labeled T01-T12) + COUNTER + TAKE_AWAY
    for (let i = 1; i <= 20; i += 1) {
      const code = `T${String(i).padStart(2, '0')}`;
      const id = `77777777-7777-4777-8777-${String(i).padStart(12, '0')}`;
      const label = TABLE_LABELS[code] ?? null;
      await client.query(
        `INSERT INTO cafe_tables (id, table_code, label, is_active)
         VALUES ($1, $2, $3, TRUE)
         ON CONFLICT (table_code) DO UPDATE
         SET label = COALESCE(cafe_tables.label, EXCLUDED.label),
             is_active = TRUE`,
        [id, code, label],
      );
    }
    await client.query(
      `INSERT INTO cafe_tables (id, table_code, is_active)
       VALUES
         ('77777777-7777-4777-8777-000000000099', 'COUNTER', TRUE),
         ('77777777-7777-4777-8777-000000000098', 'TAKE_AWAY', TRUE)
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

    // 4. Seed 10 products, option groups, and options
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

    // 5. Seed coupons (STARS20, FLASH10 + 2 T&C-ready coupons)
    const pastryComboConditions = JSON.stringify([
      {
        target_type: 'CATEGORY',
        target_id: CAT_PASTRIES_ID,
        target_label: 'Pastries',
        min_qty: 1,
      },
      {
        target_type: 'PRODUCT',
        target_id: PROD_CAPPUCCINO_ID,
        target_label: 'Cappuccino Latte',
        min_qty: 1,
      },
    ]);

    await client.query(
      `INSERT INTO coupons (
         id, code, discount_type, discount_value, min_subtotal_idr, max_discount_idr,
         max_uses, used_count, starts_at, expires_at, is_active, terms_description, conditions_json
       ) VALUES
         ($1, 'STARS20', 'PERCENT', 20, 50000, NULL, 100, 1, '2026-01-01T00:00:00Z', '2027-12-31T23:59:59Z', TRUE, '20% off orders with minimum subtotal Rp 50.000.', '[]'::jsonb),
         ($2, 'FLASH10', 'FIXED', 10000, 0, NULL, 1, 0, '2026-01-01T00:00:00Z', '2027-12-31T23:59:59Z', TRUE, 'Flash Rp 10.000 discount (1 total redemption).', '[]'::jsonb),
         ($3, 'PASTRYCOMBO', 'PERCENT', 15, 0, 25000, 200, 0, '2026-01-01T00:00:00Z', '2027-12-31T23:59:59Z', TRUE, 'Buy min 1 Pastry + 1 Cappuccino Latte for 15% off (max Rp 25.000).', $5::jsonb),
         ($4, 'WEEKEND10K', 'FIXED', 10000, 60000, NULL, 150, 0, '2026-01-01T00:00:00Z', '2027-12-31T23:59:59Z', TRUE, 'Fixed Rp 10.000 off orders with minimum subtotal Rp 60.000.', '[]'::jsonb)
       ON CONFLICT (code) DO UPDATE
       SET terms_description = EXCLUDED.terms_description,
           conditions_json = EXCLUDED.conditions_json
       WHERE coupons.id = $3`,
      [
        COUPON_STARS20_ID,
        COUPON_FLASH10_ID,
        COUPON_PASTRYCOMBO_ID,
        COUPON_WEEKEND10K_ID,
        pastryComboConditions,
      ],
    );

    // 6. Seed 10 realistic dummy orders, items, invoices, and audit logs idempotently
    for (let idx = 0; idx < seedOrders.length; idx += 1) {
      const orderSpec = seedOrders[idx]!;
      const resolvedItems = orderSpec.items.map((item) => {
        const product = productById.get(item.productId)!;
        const deltaSum = item.options.reduce((acc, opt) => acc + opt.price_delta_idr, 0);
        const unitTotalIdr = product.priceIdr + deltaSum;
        const lineSubtotalIdr = unitTotalIdr * item.quantity;
        return {
          ...item,
          categoryName: product.categoryName,
          productName: product.name,
          unitBasePriceIdr: product.priceIdr,
          unitTotalIdr,
          lineSubtotalIdr,
        };
      });

      const subtotalIdr = resolvedItems.reduce((sum, item) => sum + item.lineSubtotalIdr, 0);
      const discountIdr = orderSpec.couponDiscountType
        ? calculateCouponDiscountIdr(subtotalIdr, {
            discount_type: orderSpec.couponDiscountType,
            discount_value: orderSpec.couponDiscountValue,
            min_subtotal_idr: orderSpec.couponMinSubtotal,
            max_discount_idr: null,
          })
        : 0;
      const totals = calculateOrderTotals(
        subtotalIdr,
        discountIdr,
        orderSpec.paymentMethod,
        orderSpec.applyCashRounding,
        DEFAULT_SERVICE_CHARGE_IDR,
      );
      const netProductSalesIdr = totals.subtotal_idr - totals.discount_idr;
      const isCancelled = orderSpec.orderStatus === 'CANCELLED';
      const isPaid = orderSpec.orderStatus !== 'WAITING_PAYMENT' && !isCancelled;

      const orderInsert = await client.query<{ id: string }>(
        `INSERT INTO orders (
           id, slip_code, receipt_lookup_code, source, table_code, customer_name,
           order_status, payment_status, payment_method, coupon_id, coupon_code_snapshot,
           subtotal_idr, discount_idr, service_charge_idr, taxable_idr, tax_idr, pre_rounding_total_idr,
           rounding_adjustment_idr, final_total_idr, cancel_reason, expires_at, paid_at, created_at, updated_at
         ) VALUES (
           $1, $2, $2, $3, $4, $5,
           $6, $7, $8, $9, $10,
           $11, $12, $13, $14, $15, $16,
           $17, $18, $19, $20, $21, $22, $22
         )
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          orderSpec.id,
          orderSpec.orderCode,
          orderSpec.source,
          orderSpec.tableCode,
          orderSpec.customerName,
          orderSpec.orderStatus,
          isPaid ? 'PAID' : 'UNPAID',
          orderSpec.paymentMethod,
          orderSpec.couponId,
          orderSpec.couponCode,
          totals.subtotal_idr,
          totals.discount_idr,
          totals.service_charge_idr,
          totals.taxable_idr,
          totals.tax_idr,
          totals.pre_rounding_total_idr,
          totals.rounding_adjustment_idr,
          totals.final_total_idr,
          orderSpec.cancelReason ?? null,
          orderSpec.expiresAtIso,
          isPaid ? orderSpec.createdAtIso : null,
          orderSpec.createdAtIso,
        ],
      );

      if (orderInsert.rowCount === 0) {
        // Idempotent backfill of the unified SGC-XXXXXX code on previously seeded rows (Rule A1)
        await client.query(
          `UPDATE orders SET slip_code = $2, receipt_lookup_code = $2
           WHERE id = $1 AND (slip_code <> $2 OR receipt_lookup_code IS DISTINCT FROM $2)`,
          [orderSpec.id, orderSpec.orderCode],
        );
        if (!isPaid && !isCancelled) {
          // Keep seeded WAITING_PAYMENT fixtures active across multi-day test runs
          await client.query(
            `UPDATE orders SET expires_at = $2
             WHERE id = $1 AND order_status = 'WAITING_PAYMENT' AND expires_at < NOW() + INTERVAL '1 hour'`,
            [orderSpec.id, orderSpec.expiresAtIso],
          );
        }
        if (orderSpec.invoiceId) {
          await client.query(
            `UPDATE invoices SET receipt_lookup_code = $2
             WHERE id = $1 AND receipt_lookup_code <> $2`,
            [orderSpec.invoiceId, orderSpec.orderCode],
          );
        }
        // Idempotent backfill for Stage 2.5A seeded orders that had service_charge_idr = 0
        await client.query(
          `UPDATE orders
           SET service_charge_idr = $2,
               taxable_idr = $3,
               tax_idr = $4,
               pre_rounding_total_idr = $5,
               rounding_adjustment_idr = $6,
               final_total_idr = $7
           WHERE id = $1 AND service_charge_idr = 0`,
          [
            orderSpec.id,
            totals.service_charge_idr,
            totals.taxable_idr,
            totals.tax_idr,
            totals.pre_rounding_total_idr,
            totals.rounding_adjustment_idr,
            totals.final_total_idr,
          ],
        );
        if (isPaid && orderSpec.invoiceId) {
          const cashChange =
            orderSpec.cashReceivedIdr !== null
              ? orderSpec.cashReceivedIdr - totals.final_total_idr
              : null;
          await client.query(
            `UPDATE invoices
             SET service_charge_idr = $2,
                 net_product_sales_idr = $3,
                 tax_11_idr = $4,
                 rounding_nominal_idr = $5,
                 final_total_idr = $6,
                 cash_change_idr = $7
             WHERE id = $1 AND service_charge_idr = 0`,
            [
              orderSpec.invoiceId,
              totals.service_charge_idr,
              netProductSalesIdr,
              totals.tax_idr,
              totals.rounding_adjustment_idr,
              totals.final_total_idr,
              cashChange,
            ],
          );
        }
        continue;
      }

      for (const item of resolvedItems) {
        await client.query(
          `INSERT INTO order_items (
             id, order_id, product_id, category_name_snapshot, product_name_snapshot,
             unit_base_price_idr, options_snapshot_json, unit_total_idr, quantity,
             line_subtotal_idr, optional_request
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11)
           ON CONFLICT (id) DO NOTHING`,
          [
            item.id,
            orderSpec.id,
            item.productId,
            item.categoryName,
            item.productName,
            item.unitBasePriceIdr,
            JSON.stringify(item.options),
            item.unitTotalIdr,
            item.quantity,
            item.lineSubtotalIdr,
            item.optionalRequest,
          ],
        );
      }

      const itemsSnapshot = resolvedItems.map((item) => ({
        id: item.id,
        order_id: orderSpec.id,
        product_id: item.productId,
        category_name_snapshot: item.categoryName,
        product_name_snapshot: item.productName,
        unit_base_price_idr: item.unitBasePriceIdr,
        options_snapshot_json: item.options,
        unit_total_idr: item.unitTotalIdr,
        quantity: item.quantity,
        line_subtotal_idr: item.lineSubtotalIdr,
        optional_request: item.optionalRequest,
      }));

      if (isPaid && orderSpec.invoiceId && orderSpec.invoiceSuffix) {
        const wibDate = formatWibDateKey(new Date(orderSpec.createdAtIso));
        const invoiceNumber = `INV-${wibDate}-${orderSpec.invoiceSuffix}`;
        const cashChange =
          orderSpec.cashReceivedIdr !== null
            ? orderSpec.cashReceivedIdr - totals.final_total_idr
            : null;

        await client.query(
          `INSERT INTO invoices (
             id, order_id, invoice_number, receipt_lookup_code, customer_name, table_code,
             payment_method, subtotal_idr, discount_idr, service_charge_idr, net_product_sales_idr,
             tax_11_idr, rounding_nominal_idr, final_total_idr, cash_received_idr,
             cash_change_idr, payment_reference, cashier_user_id, items_snapshot_json, issued_at
           ) VALUES (
             $1, $2, $3, $4, $5, $6,
             $7, $8, $9, $10, $11,
             $12, $13, $14, $15,
             $16, $17, $18, $19::jsonb, $20
           )
           ON CONFLICT (id) DO NOTHING`,
          [
            orderSpec.invoiceId,
            orderSpec.id,
            invoiceNumber,
            orderSpec.orderCode,
            orderSpec.customerName,
            orderSpec.tableCode,
            orderSpec.paymentMethod,
            totals.subtotal_idr,
            totals.discount_idr,
            totals.service_charge_idr,
            netProductSalesIdr,
            totals.tax_idr,
            totals.rounding_adjustment_idr,
            totals.final_total_idr,
            orderSpec.cashReceivedIdr,
            cashChange,
            orderSpec.paymentReference,
            STAFF_CASHIER_ID,
            JSON.stringify(itemsSnapshot),
            orderSpec.createdAtIso,
          ],
        );
      }

      const auditSuffix = String(idx + 1).padStart(2, '0');
      const createdByWalkIn = orderSpec.source === 'CASHIER_WALK_IN';
      await client.query(
        `INSERT INTO order_audit_logs (
           id, order_id, actor_type, actor_user_id, actor_full_name, actor_role, action,
           before_snapshot_json, after_snapshot_json, metadata_json, created_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, 'ORDER_CREATED',
           NULL, $7::jsonb, $8::jsonb, $9
         )
         ON CONFLICT (id) DO NOTHING`,
        [
          `bbbbbbbb-bbbb-4bbb-8bbb-0000000001${auditSuffix}`,
          orderSpec.id,
          createdByWalkIn ? 'STAFF' : 'GUEST',
          createdByWalkIn ? STAFF_CASHIER_ID : null,
          createdByWalkIn ? STAFF_CASHIER_FULL_NAME : 'Guest Customer',
          createdByWalkIn ? 'CASHIER' : 'GUEST',
          JSON.stringify({
            order_code: orderSpec.orderCode,
            order_status: 'WAITING_PAYMENT',
            items_count: resolvedItems.length,
            final_total_idr: totals.final_total_idr,
          }),
          JSON.stringify({
            source: orderSpec.source,
            table_code: orderSpec.tableCode,
            payment_method: orderSpec.paymentMethod,
            coupon_code: orderSpec.couponCode,
          }),
          orderSpec.createdAtIso,
        ],
      );

      if (isPaid) {
        if (idx === 0) {
          await client.query(
            `INSERT INTO order_audit_logs (
               id, order_id, actor_type, actor_user_id, actor_full_name, actor_role, action,
               before_snapshot_json, after_snapshot_json, metadata_json, created_at
             ) VALUES (
               $1, $2, 'STAFF', $3, $4, 'CASHIER', 'ORDER_EDITED_BY_CASHIER',
               $5::jsonb, $6::jsonb, $7::jsonb, $8
             )
             ON CONFLICT (id) DO NOTHING`,
            [
              `bbbbbbbb-bbbb-4bbb-8bbb-0000000003${auditSuffix}`,
              orderSpec.id,
              STAFF_CASHIER_ID,
              STAFF_CASHIER_FULL_NAME,
              JSON.stringify({
                table_code: orderSpec.tableCode,
                subtotal_idr: 38_000,
                items: [{ name: 'Cappuccino Latte', qty: 1 }],
              }),
              JSON.stringify({
                table_code: orderSpec.tableCode,
                subtotal_idr: totals.subtotal_idr,
                items: resolvedItems.map((i) => ({ name: i.productName, qty: i.quantity })),
              }),
              JSON.stringify({ note: 'Customer added Butter Croissant (warmed) at counter' }),
              orderSpec.createdAtIso,
            ],
          );
        }
        const wibDate = formatWibDateKey(new Date(orderSpec.createdAtIso));
        const seededInvoiceNumber = orderSpec.invoiceSuffix
          ? `INV-${wibDate}-${orderSpec.invoiceSuffix}`
          : null;
        const cashChange =
          orderSpec.cashReceivedIdr !== null
            ? orderSpec.cashReceivedIdr - totals.final_total_idr
            : null;
        await client.query(
          `INSERT INTO order_audit_logs (
             id, order_id, actor_type, actor_user_id, actor_full_name, actor_role, action,
             before_snapshot_json, after_snapshot_json, metadata_json, created_at
           ) VALUES (
             $1, $2, 'STAFF', $3, $4, 'CASHIER', 'PAYMENT_VERIFIED',
             '{"order_status":"WAITING_PAYMENT"}'::jsonb, $5::jsonb, $6::jsonb, $7
           )
           ON CONFLICT (id) DO NOTHING`,
          [
            `bbbbbbbb-bbbb-4bbb-8bbb-0000000002${auditSuffix}`,
            orderSpec.id,
            STAFF_CASHIER_ID,
            STAFF_CASHIER_FULL_NAME,
            JSON.stringify({
              order_status: orderSpec.orderStatus,
              receipt_lookup_code: orderSpec.orderCode,
              invoice_number: seededInvoiceNumber,
              rounding_adjustment_idr: totals.rounding_adjustment_idr,
              final_total_idr: totals.final_total_idr,
            }),
            JSON.stringify({
              payment_method: orderSpec.paymentMethod,
              dibuletin: orderSpec.applyCashRounding,
              cash_received_idr: orderSpec.cashReceivedIdr,
              cash_change_idr: cashChange,
            }),
            orderSpec.createdAtIso,
          ],
        );
      } else if (isCancelled) {
        await client.query(
          `INSERT INTO order_audit_logs (
             id, order_id, actor_type, actor_user_id, actor_full_name, actor_role, action,
             before_snapshot_json, after_snapshot_json, metadata_json, created_at
           ) VALUES (
             $1, $2, 'SYSTEM', NULL, 'System Worker', 'SYSTEM', 'AUTO_CANCELLED_UNPAID_30M',
             '{"order_status":"WAITING_PAYMENT","payment_status":"UNPAID"}'::jsonb,
             '{"order_status":"CANCELLED","cancel_reason":"AUTO_CANCELLED_UNPAID_30M"}'::jsonb,
             '{"worker":"unpaidAutoCancel"}'::jsonb,
             $3
           )
           ON CONFLICT (id) DO NOTHING`,
          [`bbbbbbbb-bbbb-4bbb-8bbb-0000000002${auditSuffix}`, orderSpec.id, orderSpec.expiresAtIso],
        );
      }
    }

    // 7. Seed sample staff & sales export audit entries with immutable actor_full_name snapshots
    await client.query(
      `INSERT INTO staff_audit_logs (
         id, staff_id, target_username, actor_user_id, actor_username, actor_full_name, actor_role, action, summary, created_at
       ) VALUES
         ('dddddddd-dddd-4ddd-8ddd-000000000001', $1, 'admin', $2, 'developer', $3, 'DEVELOPER', 'STAFF_EMAIL_OTP_VERIFIED', 'Verified Email OTP for admin; status set to ACTIVE.', '2026-12-01T02:05:00Z'),
         ('dddddddd-dddd-4ddd-8ddd-000000000002', $4, 'cashier', $1, 'admin', $5, 'ADMIN', 'STAFF_EMAIL_OTP_VERIFIED', 'Verified Email OTP for cashier; status set to ACTIVE.', '2026-12-01T02:10:00Z')
       ON CONFLICT (id) DO NOTHING`,
      [STAFF_ADMIN_ID, STAFF_DEV_ID, STAFF_DEV_FULL_NAME, STAFF_CASHIER_ID, STAFF_ADMIN_FULL_NAME],
    );

    await client.query(
      `INSERT INTO sales_report_export_logs (
         id, actor_user_id, actor_username_snapshot, actor_full_name, period, filter_snapshot_json,
         invoice_count, total_revenue_idr, total_rounding_nominal_idr, exported_at
       ) VALUES (
         'eeeeeeee-eeee-4eee-8eee-000000000001', $1, 'developer', $2, 'CUSTOM',
         '{"format":"PDF","date_mode":"DATE_RANGE","payment_method":"ALL","date_from_wib":"2026-12-02","date_to_wib":"2026-12-05"}'::jsonb,
         4, 290500, 500, '2026-12-05T10:00:00Z'
       )
       ON CONFLICT (id) DO NOTHING`,
      [STAFF_DEV_ID, STAFF_DEV_FULL_NAME],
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
