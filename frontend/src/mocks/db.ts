import {
  calculateCashChangeDenominations,
  calculateCouponDiscountIdr,
  calculateOrderTotals,
  DEFAULT_SERVICE_CHARGE_IDR,
  evaluateCouponConditions,
  formatWibDateKey,
  QRIS_UNIQUE_CODE_MAX,
  QRIS_UNIQUE_CODE_MIN,
  validatePasswordStrength,
  type CategoryDto,
  type CouponConditionCartItem,
  type CouponDto,
  type CreateCouponRequest,
  type CreateOrderRequest,
  type CreateStaffRequest,
  type DashboardRange,
  type DashboardResponse,
  type InvoiceDto,
  type OrderAuditLogDto,
  type OrderDto,
  type OrderItemDto,
  type OrderItemInput,
  type ProductAuditLogDto,
  type ProductDto,
  type RevenueByCategoryItem,
  type RevenueSeriesPoint,
  type SalesExportLogDto,
  type SalesPeriod,
  type SalesSummaryResponse,
  type StaffUserDto,
  type StoreSettingsDto,
  type TableDto,
  type TopProductSales,
  type UnavailableItem,
  type UpdateOrderItemsRequest,
  type UpdateOrderStatusRequest,
  type VerifyPaymentRequest,
  type VerifyPaymentResponse,
} from '@starsglu/contracts';

const UNAMBIGUOUS_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function randomFromAlphabet(length: number): string {
  let result = '';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  for (const byte of bytes) {
    result += UNAMBIGUOUS_ALPHABET[byte % UNAMBIGUOUS_ALPHABET.length];
  }
  return result;
}

/** Unified order + tracking code (Rule A1), minted at order creation. */
function generateMockOrderCode(): string {
  return `SGC-${randomFromAlphabet(6)}`;
}

// Deterministic UUIDs for Stage 1 seed entities
const CAT_COFFEE_ID = '11111111-1111-4111-8111-111111111101';
const CAT_NON_COFFEE_ID = '11111111-1111-4111-8111-111111111102';
const CAT_PASTRIES_ID = '11111111-1111-4111-8111-111111111103';

export const PROD_CAPPUCCINO_ID = '22222222-2222-4222-8222-222222222201';
export const PROD_SIGNATURE_ID = '22222222-2222-4222-8222-222222222202';
export const PROD_AMERICANO_ID = '22222222-2222-4222-8222-222222222203';
export const PROD_MATCHA_ID = '22222222-2222-4222-8222-222222222204';
export const PROD_CROISSANT_ID = '22222222-2222-4222-8222-222222222205';
export const PROD_CARAMEL_MACCHIATO_ID = '22222222-2222-4222-8222-222222222206';
export const PROD_COLD_BREW_TONIC_ID = '22222222-2222-4222-8222-222222222207';
export const PROD_HOJICHA_ID = '22222222-2222-4222-8222-222222222208';
export const PROD_CHOC_TART_ID = '22222222-2222-4222-8222-222222222209';
export const PROD_ALMOND_FINANCIER_ID = '22222222-2222-4222-8222-222222222210';
export const PROD_OAT_HAZELNUT_ID = '22222222-2222-4222-8222-222222222211';
export const PROD_YUZU_TEA_ID = '22222222-2222-4222-8222-222222222212';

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

export const MOCK_DEFAULT_OTP = '123456';

function buildBeverageOptionGroups(productId: string, seedSuffix: string) {
  const tempGroupId = `55555555-5555-4555-8555-${seedSuffix}000001`;
  const sizeGroupId = `55555555-5555-4555-8555-${seedSuffix}000002`;
  const sugarGroupId = `55555555-5555-4555-8555-${seedSuffix}000003`;
  const iceGroupId = `55555555-5555-4555-8555-${seedSuffix}000004`;
  const addonGroupId = `55555555-5555-4555-8555-${seedSuffix}000005`;

  return [
    {
      id: tempGroupId,
      product_id: productId,
      name: 'Temperature',
      selection_type: 'SINGLE' as const,
      is_required: true,
      display_order: 1,
      options: [
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000101`,
          group_id: tempGroupId,
          name: 'Hot',
          price_delta_idr: 0,
          is_available: true,
          display_order: 1,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000102`,
          group_id: tempGroupId,
          name: 'Iced',
          price_delta_idr: 0,
          is_available: true,
          display_order: 2,
        },
      ],
    },
    {
      id: sizeGroupId,
      product_id: productId,
      name: 'Cup Size',
      selection_type: 'SINGLE' as const,
      is_required: true,
      display_order: 2,
      options: [
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000201`,
          group_id: sizeGroupId,
          name: 'Regular',
          price_delta_idr: 0,
          is_available: true,
          display_order: 1,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000202`,
          group_id: sizeGroupId,
          name: 'Large',
          price_delta_idr: 6_000,
          is_available: true,
          display_order: 2,
        },
      ],
    },
    {
      id: sugarGroupId,
      product_id: productId,
      name: 'Sugar Level',
      selection_type: 'SINGLE' as const,
      is_required: false,
      display_order: 3,
      options: [
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000301`,
          group_id: sugarGroupId,
          name: 'Normal Sugar',
          price_delta_idr: 0,
          is_available: true,
          display_order: 1,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000302`,
          group_id: sugarGroupId,
          name: 'Less Sugar',
          price_delta_idr: 0,
          is_available: true,
          display_order: 2,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000303`,
          group_id: sugarGroupId,
          name: 'No Sugar',
          price_delta_idr: 0,
          is_available: true,
          display_order: 3,
        },
      ],
    },
    {
      id: iceGroupId,
      product_id: productId,
      name: 'Ice Level',
      selection_type: 'SINGLE' as const,
      is_required: false,
      display_order: 4,
      options: [
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000401`,
          group_id: iceGroupId,
          name: 'Normal Ice',
          price_delta_idr: 0,
          is_available: true,
          display_order: 1,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000402`,
          group_id: iceGroupId,
          name: 'Less Ice',
          price_delta_idr: 0,
          is_available: true,
          display_order: 2,
        },
      ],
    },
    {
      id: addonGroupId,
      product_id: productId,
      name: 'Add-Ons',
      selection_type: 'MULTIPLE' as const,
      is_required: false,
      display_order: 5,
      options: [
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000501`,
          group_id: addonGroupId,
          name: 'Espresso Shot',
          price_delta_idr: 5_000,
          is_available: true,
          display_order: 1,
        },
        {
          id: `66666666-6666-4666-8666-${seedSuffix}000502`,
          group_id: addonGroupId,
          name: 'Oat Milk',
          price_delta_idr: 7_000,
          is_available: true,
          display_order: 2,
        },
      ],
    },
  ];
}

export interface MockOtpRecord {
  code: string;
  expiresAtMs: number;
  attempts: number;
  lastSentAtMs: number;
}

export interface StaffAuditLogEntry {
  id: string;
  staff_id: string | null;
  target_username: string;
  actor_user_id: string | null;
  actor_username: string;
  actor_full_name: string;
  actor_role: string;
  action: string;
  summary: string;
  created_at: string;
}

export interface MockTotpChallengeRecord {
  userId: string;
  mode: 'VERIFY';
  expiresAtMs: number;
}

export interface MockAdminTotpSetupRecord {
  targetUserId: string;
  actorUserId: string;
  pendingSecret: string;
  expiresAtMs: number;
}

export interface MockDbState {
  storeSettings: StoreSettingsDto;
  categories: CategoryDto[];
  products: ProductDto[];
  tables: TableDto[];
  coupons: CouponDto[];
  staffUsers: StaffUserDto[];
  staffPasswords: Record<string, string>;
  staffOtps: Record<string, MockOtpRecord>;
  staffTotpSecrets: Record<string, string>;
  staffBackupCodes: Record<string, string[]>;
  totpChallenges: Record<string, MockTotpChallengeRecord>;
  adminTotpSetups: Record<string, MockAdminTotpSetupRecord>;
  totpFailedAttempts: Record<string, number>;
  currentStaffId: string | null;
  orders: OrderDto[];
  invoices: InvoiceDto[];
  orderAuditLogs: OrderAuditLogDto[];
  productAuditLogs: ProductAuditLogDto[];
  staffAuditLogs: StaffAuditLogEntry[];
  salesExportLogs: SalesExportLogDto[];
  idempotencyOrderIds: Record<string, string>;
  activeGuestUnpaidCount: number;
  failedLookupCount: number;
}

function createSeedState(): MockDbState {
  const nowIso = new Date().toISOString();
  const categories: CategoryDto[] = [
    { id: CAT_COFFEE_ID, name: 'Coffee', slug: 'coffee', display_order: 1, is_active: true },
    {
      id: CAT_NON_COFFEE_ID,
      name: 'Non-Coffee',
      slug: 'non-coffee',
      display_order: 2,
      is_active: true,
    },
    { id: CAT_PASTRIES_ID, name: 'Pastries', slug: 'pastries', display_order: 3, is_active: true },
  ];

  const croissantGroupId = '55555555-5555-4555-8555-000005000001';
  const products: ProductDto[] = [
    {
      id: PROD_CAPPUCCINO_ID,
      category_id: CAT_COFFEE_ID,
      category_name: 'Coffee',
      name: 'Cappuccino Latte',
      description: 'Double shot house Arabica with silky steamed milk microfoam.',
      price_idr: 32_000,
      image_key: 'products/cappuccino-latte.svg',
      image_url: '/images/cappuccino-latte.svg',
      is_available: true,
      archived_at: null,
      option_groups: buildBeverageOptionGroups(PROD_CAPPUCCINO_ID, '000001'),
    },
    {
      id: PROD_SIGNATURE_ID,
      category_id: CAT_COFFEE_ID,
      category_name: 'Coffee',
      name: 'StarsGlu Signature Latte',
      description: 'Signature palm-caramel espresso shaken with cold textured milk.',
      price_idr: 30_000,
      image_key: 'products/signature-latte.svg',
      image_url: '/images/signature-latte.svg',
      is_available: true,
      archived_at: null,
      option_groups: buildBeverageOptionGroups(PROD_SIGNATURE_ID, '000002'),
    },
    {
      id: PROD_AMERICANO_ID,
      category_id: CAT_COFFEE_ID,
      category_name: 'Coffee',
      name: 'Americano',
      description: 'Clean double-ristretto espresso pulled over filtered water.',
      price_idr: 25_000,
      image_key: 'products/americano.svg',
      image_url: '/images/americano.svg',
      is_available: true,
      archived_at: null,
      option_groups: buildBeverageOptionGroups(PROD_AMERICANO_ID, '000003'),
    },
    {
      id: PROD_MATCHA_ID,
      category_id: CAT_NON_COFFEE_ID,
      category_name: 'Non-Coffee',
      name: 'Matcha Latte',
      description: 'Ceremonial Uji matcha whisked fresh with creamy milk.',
      price_idr: 34_000,
      image_key: 'products/matcha-latte.svg',
      image_url: '/images/matcha-latte.svg',
      is_available: true,
      archived_at: null,
      option_groups: buildBeverageOptionGroups(PROD_MATCHA_ID, '000004'),
    },
    {
      id: PROD_CROISSANT_ID,
      category_id: CAT_PASTRIES_ID,
      category_name: 'Pastries',
      name: 'Butter Croissant',
      description: 'Flaky French-butter laminated pastry baked every morning.',
      price_idr: 24_000,
      image_key: 'products/butter-croissant.svg',
      image_url: '/images/butter-croissant.svg',
      is_available: true,
      archived_at: null,
      option_groups: [
        {
          id: croissantGroupId,
          product_id: PROD_CROISSANT_ID,
          name: 'Serving',
          selection_type: 'SINGLE',
          is_required: false,
          display_order: 1,
          options: [
            {
              id: '66666666-6666-4666-8666-000005000101',
              group_id: croissantGroupId,
              name: 'Warmed',
              price_delta_idr: 0,
              is_available: true,
              display_order: 1,
            },
            {
              id: '66666666-6666-4666-8666-000005000102',
              group_id: croissantGroupId,
              name: 'Room Temperature',
              price_delta_idr: 0,
              is_available: true,
              display_order: 2,
            },
          ],
        },
      ],
    },
    {
      id: PROD_CARAMEL_MACCHIATO_ID,
      category_id: CAT_COFFEE_ID,
      category_name: 'Coffee',
      name: 'Caramel Macchiato',
      description: 'Velvety vanilla milk layered with espresso and house salted caramel.',
      price_idr: 36_000,
      image_key: 'products/caramel-macchiato.svg',
      image_url: '/images/caramel-macchiato.svg',
      is_available: true,
      archived_at: null,
      option_groups: buildBeverageOptionGroups(PROD_CARAMEL_MACCHIATO_ID, '000006'),
    },
    {
      id: PROD_COLD_BREW_TONIC_ID,
      category_id: CAT_COFFEE_ID,
      category_name: 'Coffee',
      name: 'Cold Brew Tonic',
      description: '18-hour single-origin cold brew poured over botanical tonic and citrus.',
      price_idr: 33_000,
      image_key: 'products/cold-brew-tonic.svg',
      image_url: '/images/cold-brew-tonic.svg',
      is_available: true,
      archived_at: null,
      option_groups: buildBeverageOptionGroups(PROD_COLD_BREW_TONIC_ID, '000007'),
    },
    {
      id: PROD_HOJICHA_ID,
      category_id: CAT_NON_COFFEE_ID,
      category_name: 'Non-Coffee',
      name: 'Hojicha Latte',
      description: 'Slow-roasted Kyoto green tea whisked with silky steamed milk.',
      price_idr: 35_000,
      image_key: 'products/hojicha-latte.svg',
      image_url: '/images/hojicha-latte.svg',
      is_available: true,
      archived_at: null,
      option_groups: buildBeverageOptionGroups(PROD_HOJICHA_ID, '000008'),
    },
    {
      id: PROD_CHOC_TART_ID,
      category_id: CAT_PASTRIES_ID,
      category_name: 'Pastries',
      name: 'Artisan Chocolate Tart',
      description: 'Crisp cacao shell filled with rich 70% dark chocolate ganache.',
      price_idr: 28_000,
      image_key: 'products/chocolate-tart.svg',
      image_url: '/images/chocolate-tart.svg',
      is_available: true,
      archived_at: null,
      option_groups: [],
    },
    {
      id: PROD_ALMOND_FINANCIER_ID,
      category_id: CAT_PASTRIES_ID,
      category_name: 'Pastries',
      name: 'Almond Financier',
      description: 'Brown-butter almond tea cake topped with toasted almond flakes.',
      price_idr: 22_000,
      image_key: 'products/almond-financier.svg',
      image_url: '/images/almond-financier.svg',
      is_available: true,
      archived_at: null,
      option_groups: [],
    },
    {
      id: PROD_OAT_HAZELNUT_ID,
      category_id: CAT_COFFEE_ID,
      category_name: 'Coffee',
      name: 'Iced Oat Hazelnut Latte',
      description: 'Roasted Piedmont hazelnut espresso poured over creamy barista oat milk.',
      price_idr: 38_000,
      image_key: 'products/oat-hazelnut-latte.svg',
      image_url: '/images/oat-hazelnut-latte.svg',
      is_available: true,
      archived_at: null,
      option_groups: buildBeverageOptionGroups(PROD_OAT_HAZELNUT_ID, '000011'),
    },
    {
      id: PROD_YUZU_TEA_ID,
      category_id: CAT_NON_COFFEE_ID,
      category_name: 'Non-Coffee',
      name: 'Yuzu Sparkling Tea',
      description: 'Fragrant Japanese yuzu citrus layered over chilled jasmine green tea.',
      price_idr: 31_000,
      image_key: 'products/yuzu-sparkling-tea.svg',
      image_url: '/images/yuzu-sparkling-tea.svg',
      is_available: true,
      archived_at: null,
      option_groups: buildBeverageOptionGroups(PROD_YUZU_TEA_ID, '000012'),
    },
  ];

  const tables: TableDto[] = [
    ...Array.from({ length: 20 }, (_, idx) => {
      const code = `T${String(idx + 1).padStart(2, '0')}`;
      return {
        id: `77777777-7777-4777-8777-${String(idx + 1).padStart(12, '0')}`,
        table_code: code,
        label: TABLE_LABELS[code] ?? null,
        is_active: true,
      };
    }),
    {
      id: '77777777-7777-4777-8777-000000000099',
      table_code: 'COUNTER',
      is_active: true,
    },
    {
      id: '77777777-7777-4777-8777-000000000098',
      table_code: 'TAKE_AWAY',
      is_active: true,
    },
  ];

  const coupons: CouponDto[] = [
    {
      id: COUPON_STARS20_ID,
      code: 'STARS20',
      discount_type: 'PERCENT',
      discount_value: 20,
      min_subtotal_idr: 50_000,
      max_discount_idr: null,
      max_uses: 100,
      used_count: 14,
      starts_at: '2026-01-01T00:00:00Z',
      expires_at: '2027-12-31T23:59:59Z',
      is_active: true,
      terms_description: '20% off orders with minimum subtotal Rp 50.000.',
      conditions_json: [],
    },
    {
      id: COUPON_FLASH10_ID,
      code: 'FLASH10',
      discount_type: 'FIXED',
      discount_value: 10_000,
      min_subtotal_idr: 0,
      max_discount_idr: null,
      max_uses: 1,
      used_count: 0,
      starts_at: '2026-01-01T00:00:00Z',
      expires_at: '2027-12-31T23:59:59Z',
      is_active: true,
      terms_description: 'Flash Rp 10.000 discount (1 total redemption).',
      conditions_json: [],
    },
    {
      id: COUPON_PASTRYCOMBO_ID,
      code: 'PASTRYCOMBO',
      discount_type: 'PERCENT',
      discount_value: 15,
      min_subtotal_idr: 0,
      max_discount_idr: 25_000,
      max_uses: 200,
      used_count: 0,
      starts_at: '2026-01-01T00:00:00Z',
      expires_at: '2027-12-31T23:59:59Z',
      is_active: true,
      terms_description: 'Buy min 1 Pastry + 1 Cappuccino Latte for 15% off (max Rp 25.000).',
      conditions_json: [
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
      ],
    },
    {
      id: COUPON_WEEKEND10K_ID,
      code: 'WEEKEND10K',
      discount_type: 'FIXED',
      discount_value: 10_000,
      min_subtotal_idr: 60_000,
      max_discount_idr: null,
      max_uses: 150,
      used_count: 0,
      starts_at: '2026-01-01T00:00:00Z',
      expires_at: '2027-12-31T23:59:59Z',
      is_active: true,
      terms_description: 'Fixed Rp 10.000 off orders with minimum subtotal Rp 60.000.',
      conditions_json: [],
    },
  ];

  const staffUsers: StaffUserDto[] = [
    {
      id: STAFF_DEV_ID,
      username: 'developer',
      email: 'developer@starsglu.id',
      phone_number: '081200000001',
      full_name: 'Raka Pratama',
      role: 'DEVELOPER',
      status: 'ACTIVE',
      email_verified_at: '2026-12-01T02:00:00Z',
      created_at: '2026-12-01T02:00:00Z',
      totp_enabled: false,
      totp_enrolled_at: null,
    },
    {
      id: STAFF_ADMIN_ID,
      username: 'admin',
      email: 'admin@starsglu.id',
      phone_number: '081234567890',
      full_name: 'Sari Wulandari',
      role: 'ADMIN',
      status: 'ACTIVE',
      email_verified_at: '2026-12-01T02:00:00Z',
      created_at: '2026-12-01T02:00:00Z',
      totp_enabled: false,
      totp_enrolled_at: null,
    },
    {
      id: STAFF_CASHIER_ID,
      username: 'cashier',
      email: 'cashier@starsglu.id',
      phone_number: '081298765432',
      full_name: 'Rina Kusuma',
      role: 'CASHIER',
      status: 'ACTIVE',
      email_verified_at: '2026-12-01T02:00:00Z',
      created_at: '2026-12-01T02:00:00Z',
      totp_enabled: false,
      totp_enrolled_at: null,
    },
  ];

  const staffPasswords: Record<string, string> = {
    [STAFF_DEV_ID]: 'StarsGlu#2026',
    [STAFF_ADMIN_ID]: 'StarsGlu#2026',
    [STAFF_CASHIER_ID]: 'StarsGlu#2026',
  };

  const staffTotpSecrets: Record<string, string> = {};

  // Pre-seed 1 IN_PROGRESS order with SGC-8K4M9P (Journey 4 /check-order fixture)
  // and 1 COMPLETED Cash order with Dibuletin rounding (Dashboard/Sales Rounding Nominal fixture)
  const paidOrderId = '88888888-8888-4888-8888-888888888801';
  const paidItem1: OrderItemDto = {
    id: '99999999-9999-4999-8999-999999999901',
    order_id: paidOrderId,
    product_id: PROD_CAPPUCCINO_ID,
    category_name_snapshot: 'Coffee',
    product_name_snapshot: 'Cappuccino Latte',
    unit_base_price_idr: 32_000,
    options_snapshot_json: [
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
    unit_total_idr: 38_000,
    quantity: 1,
    line_subtotal_idr: 38_000,
    optional_request: 'Less ice please',
  };
  const paidItem2: OrderItemDto = {
    id: '99999999-9999-4999-8999-999999999902',
    order_id: paidOrderId,
    product_id: PROD_CROISSANT_ID,
    category_name_snapshot: 'Pastries',
    product_name_snapshot: 'Butter Croissant',
    unit_base_price_idr: 24_000,
    options_snapshot_json: [],
    unit_total_idr: 24_000,
    quantity: 1,
    line_subtotal_idr: 24_000,
    optional_request: null,
  };
  const paidTotals = calculateOrderTotals(62_000, 0, 'CASH', true, DEFAULT_SERVICE_CHARGE_IDR);
  const paidInvoice: InvoiceDto = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
    order_id: paidOrderId,
    invoice_number: `INV-${formatWibDateKey(new Date())}-9X4K2P`,
    receipt_lookup_code: 'SGC-8K4M9P',
    customer_name: 'Dimas',
    table_code: 'T04',
    payment_method: 'CASH',
    subtotal_idr: paidTotals.subtotal_idr,
    discount_idr: paidTotals.discount_idr,
    service_charge_idr: paidTotals.service_charge_idr,
    net_product_sales_idr: paidTotals.subtotal_idr - paidTotals.discount_idr,
    tax_11_idr: paidTotals.tax_idr,
    rounding_nominal_idr: paidTotals.rounding_adjustment_idr,
    unique_payment_code_idr: 0,
    final_total_idr: paidTotals.final_total_idr,
    cash_received_idr: 100_000,
    cash_change_idr: 100_000 - paidTotals.final_total_idr,
    payment_reference: null,
    cashier_user_id: STAFF_CASHIER_ID,
    cashier_username: 'cashier',
    items_snapshot_json: [paidItem1, paidItem2],
    issued_at: nowIso,
  };

  const paidOrder: OrderDto = {
    id: paidOrderId,
    slip_code: 'SGC-8K4M9P',
    receipt_lookup_code: 'SGC-8K4M9P',
    source: 'CUSTOMER_QR',
    table_code: 'T04',
    customer_name: 'Dimas',
    order_status: 'IN_PROGRESS',
    payment_status: 'PAID',
    payment_method: 'CASH',
    coupon_id: null,
    coupon_code_snapshot: null,
    ...paidTotals,
    qris_wib_date: null,
    cancel_reason: null,
    expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    paid_at: nowIso,
    created_at: nowIso,
    updated_at: nowIso,
    items: [paidItem1, paidItem2],
    invoice: paidInvoice,
  };

  // Seed 1 COMPLETED QR order so Dashboard/Sales has both Cash (with rounding) and QR
  const completedOrderId = '88888888-8888-4888-8888-888888888802';
  const completedItem: OrderItemDto = {
    id: '99999999-9999-4999-8999-999999999903',
    order_id: completedOrderId,
    product_id: PROD_MATCHA_ID,
    category_name_snapshot: 'Non-Coffee',
    product_name_snapshot: 'Matcha Latte',
    unit_base_price_idr: 34_000,
    options_snapshot_json: [
      {
        group_name: 'Temperature',
        option_id: '66666666-6666-4666-8666-000004000102',
        option_name: 'Iced',
        price_delta_idr: 0,
      },
    ],
    unit_total_idr: 34_000,
    quantity: 1,
    line_subtotal_idr: 34_000,
    optional_request: null,
  };
  const completedTotals = calculateOrderTotals(34_000, 0, 'QR', false, DEFAULT_SERVICE_CHARGE_IDR);
  const completedInvoice: InvoiceDto = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02',
    order_id: completedOrderId,
    invoice_number: `INV-${formatWibDateKey(new Date())}-4M7P3Q`,
    receipt_lookup_code: 'SGC-4M7P3Q',
    customer_name: 'Nadia',
    table_code: 'T02',
    payment_method: 'QR',
    subtotal_idr: completedTotals.subtotal_idr,
    discount_idr: completedTotals.discount_idr,
    service_charge_idr: completedTotals.service_charge_idr,
    net_product_sales_idr: completedTotals.subtotal_idr - completedTotals.discount_idr,
    tax_11_idr: completedTotals.tax_idr,
    rounding_nominal_idr: completedTotals.rounding_adjustment_idr,
    unique_payment_code_idr: 0,
    final_total_idr: completedTotals.final_total_idr,
    cash_received_idr: null,
    cash_change_idr: null,
    payment_reference: 'QRIS-REF-001',
    cashier_user_id: STAFF_CASHIER_ID,
    cashier_username: 'cashier',
    items_snapshot_json: [completedItem],
    issued_at: nowIso,
  };
  const completedOrder: OrderDto = {
    id: completedOrderId,
    slip_code: 'SGC-4M7P3Q',
    receipt_lookup_code: 'SGC-4M7P3Q',
    source: 'CUSTOMER_QR',
    table_code: 'T02',
    customer_name: 'Nadia',
    order_status: 'COMPLETED',
    payment_status: 'PAID',
    payment_method: 'QR',
    coupon_id: null,
    coupon_code_snapshot: null,
    ...completedTotals,
    qris_wib_date: null,
    cancel_reason: null,
    expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    paid_at: nowIso,
    created_at: nowIso,
    updated_at: nowIso,
    items: [completedItem],
    invoice: completedInvoice,
  };

  // Seed 1 WAITING_PAYMENT order for Cashier queue inspection
  const waitingOrderId = '88888888-8888-4888-8888-888888888803';
  const waitingItem: OrderItemDto = {
    id: '99999999-9999-4999-8999-999999999904',
    order_id: waitingOrderId,
    product_id: PROD_SIGNATURE_ID,
    category_name_snapshot: 'Coffee',
    product_name_snapshot: 'StarsGlu Signature Latte',
    unit_base_price_idr: 30_000,
    options_snapshot_json: [
      {
        group_name: 'Temperature',
        option_id: '66666666-6666-4666-8666-000002000102',
        option_name: 'Iced',
        price_delta_idr: 0,
      },
      {
        group_name: 'Cup Size',
        option_id: '66666666-6666-4666-8666-000002000201',
        option_name: 'Regular',
        price_delta_idr: 0,
      },
    ],
    unit_total_idr: 30_000,
    quantity: 2,
    line_subtotal_idr: 60_000,
    optional_request: null,
  };
  const waitingTotals = calculateOrderTotals(60_000, 0, 'CASH', false, DEFAULT_SERVICE_CHARGE_IDR);
  const waitingOrder: OrderDto = {
    id: waitingOrderId,
    slip_code: 'SGC-7R2N4T',
    receipt_lookup_code: 'SGC-7R2N4T',
    source: 'CUSTOMER_QR',
    table_code: 'T08',
    customer_name: 'Arief',
    order_status: 'WAITING_PAYMENT',
    payment_status: 'UNPAID',
    payment_method: 'CASH',
    coupon_id: null,
    coupon_code_snapshot: null,
    ...waitingTotals,
    qris_wib_date: null,
    cancel_reason: null,
    expires_at: new Date(Date.now() + 28 * 60_000).toISOString(),
    paid_at: null,
    created_at: nowIso,
    updated_at: nowIso,
    items: [waitingItem],
    invoice: null,
  };

  // Seed 2nd WAITING_PAYMENT order with STARS20 coupon for Cashier edit/revalidation & Dibuletin testing
  const waitingCouponOrderId = '88888888-8888-4888-8888-888888888804';
  const waitingCouponItem: OrderItemDto = {
    id: '99999999-9999-4999-8999-999999999905',
    order_id: waitingCouponOrderId,
    product_id: PROD_CAPPUCCINO_ID,
    category_name_snapshot: 'Coffee',
    product_name_snapshot: 'Cappuccino Latte',
    unit_base_price_idr: 32_000,
    options_snapshot_json: [
      {
        group_name: 'Temperature',
        option_id: '66666666-6666-4666-8666-000001000101',
        option_name: 'Hot',
        price_delta_idr: 0,
      },
      {
        group_name: 'Cup Size',
        option_id: '66666666-6666-4666-8666-000001000201',
        option_name: 'Regular',
        price_delta_idr: 0,
      },
    ],
    unit_total_idr: 32_000,
    quantity: 2,
    line_subtotal_idr: 64_000,
    optional_request: 'Extra hot foam',
  };
  const waitingCouponTotals = calculateOrderTotals(64_000, 12_800, 'CASH', false, DEFAULT_SERVICE_CHARGE_IDR);
  const waitingCouponOrder: OrderDto = {
    id: waitingCouponOrderId,
    slip_code: 'SGC-5C9W3D',
    receipt_lookup_code: 'SGC-5C9W3D',
    source: 'CUSTOMER_QR',
    table_code: 'T05',
    customer_name: 'Maya',
    order_status: 'WAITING_PAYMENT',
    payment_status: 'UNPAID',
    payment_method: 'CASH',
    coupon_id: COUPON_STARS20_ID,
    coupon_code_snapshot: 'STARS20',
    ...waitingCouponTotals,
    qris_wib_date: null,
    cancel_reason: null,
    expires_at: new Date(Date.now() + 26 * 60_000).toISOString(),
    paid_at: null,
    created_at: nowIso,
    updated_at: nowIso,
    items: [waitingCouponItem],
    invoice: null,
  };

  // Historical settled orders (2d, 4d, 12d ago) so Dashboard 7d/30d/12m & Sales TODAY/WEEKLY/MONTHLY show distinct WIB periods
  const twoDaysAgoIso = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const fourDaysAgoIso = new Date(Date.now() - 4 * 86_400_000).toISOString();
  const twelveDaysAgoIso = new Date(Date.now() - 12 * 86_400_000).toISOString();
  const autoCancelledIso = new Date(Date.now() - 90 * 60_000).toISOString();

  const histOrder1Id = '88888888-8888-4888-8888-888888888811';
  const histItem1: OrderItemDto = {
    id: '99999999-9999-4999-8999-999999999911',
    order_id: histOrder1Id,
    product_id: PROD_SIGNATURE_ID,
    category_name_snapshot: 'Coffee',
    product_name_snapshot: 'StarsGlu Signature Latte',
    unit_base_price_idr: 30_000,
    options_snapshot_json: [],
    unit_total_idr: 30_000,
    quantity: 3,
    line_subtotal_idr: 90_000,
    optional_request: 'Less ice, oat milk',
  };
  const histTotals1 = calculateOrderTotals(90_000, 0, 'CASH', true, DEFAULT_SERVICE_CHARGE_IDR);
  const histInvoice1: InvoiceDto = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11',
    order_id: histOrder1Id,
    invoice_number: `INV-${formatWibDateKey(new Date(twoDaysAgoIso))}-2H7K9M`,
    receipt_lookup_code: 'SGC-2H7K9M',
    customer_name: 'Ayu Lestari',
    table_code: 'T07',
    payment_method: 'CASH',
    subtotal_idr: histTotals1.subtotal_idr,
    discount_idr: histTotals1.discount_idr,
    service_charge_idr: histTotals1.service_charge_idr,
    net_product_sales_idr: histTotals1.subtotal_idr - histTotals1.discount_idr,
    tax_11_idr: histTotals1.tax_idr,
    rounding_nominal_idr: histTotals1.rounding_adjustment_idr,
    unique_payment_code_idr: 0,
    final_total_idr: histTotals1.final_total_idr,
    cash_received_idr: 100_000,
    cash_change_idr: 100_000 - histTotals1.final_total_idr,
    payment_reference: null,
    cashier_user_id: STAFF_CASHIER_ID,
    cashier_username: 'cashier',
    items_snapshot_json: [histItem1],
    issued_at: twoDaysAgoIso,
  };
  const histOrder1: OrderDto = {
    id: histOrder1Id,
    slip_code: 'SGC-2H7K9M',
    receipt_lookup_code: 'SGC-2H7K9M',
    source: 'CUSTOMER_QR',
    table_code: 'T07',
    customer_name: 'Ayu Lestari',
    order_status: 'COMPLETED',
    payment_status: 'PAID',
    payment_method: 'CASH',
    coupon_id: null,
    coupon_code_snapshot: null,
    ...histTotals1,
    qris_wib_date: null,
    cancel_reason: null,
    expires_at: twoDaysAgoIso,
    paid_at: twoDaysAgoIso,
    created_at: twoDaysAgoIso,
    updated_at: twoDaysAgoIso,
    items: [histItem1],
    invoice: histInvoice1,
  };

  const histOrder2Id = '88888888-8888-4888-8888-888888888812';
  const histItem2: OrderItemDto = {
    id: '99999999-9999-4999-8999-999999999912',
    order_id: histOrder2Id,
    product_id: PROD_AMERICANO_ID,
    category_name_snapshot: 'Coffee',
    product_name_snapshot: 'Americano',
    unit_base_price_idr: 25_000,
    options_snapshot_json: [],
    unit_total_idr: 25_000,
    quantity: 4,
    line_subtotal_idr: 100_000,
    optional_request: 'Extra hot, separate sugar',
  };
  const histTotals2 = calculateOrderTotals(100_000, 20_000, 'QR', false, DEFAULT_SERVICE_CHARGE_IDR);
  const histInvoice2: InvoiceDto = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12',
    order_id: histOrder2Id,
    invoice_number: `INV-${formatWibDateKey(new Date(fourDaysAgoIso))}-4J8N2Q`,
    receipt_lookup_code: 'SGC-4J8N2Q',
    customer_name: 'Fajar Hidayat',
    table_code: 'T11',
    payment_method: 'QR',
    subtotal_idr: histTotals2.subtotal_idr,
    discount_idr: histTotals2.discount_idr,
    service_charge_idr: histTotals2.service_charge_idr,
    net_product_sales_idr: histTotals2.subtotal_idr - histTotals2.discount_idr,
    tax_11_idr: histTotals2.tax_idr,
    rounding_nominal_idr: histTotals2.rounding_adjustment_idr,
    unique_payment_code_idr: 0,
    final_total_idr: histTotals2.final_total_idr,
    cash_received_idr: null,
    cash_change_idr: null,
    payment_reference: 'QRIS-HIST-002',
    cashier_user_id: STAFF_CASHIER_ID,
    cashier_username: 'cashier',
    items_snapshot_json: [histItem2],
    issued_at: fourDaysAgoIso,
  };
  const histOrder2: OrderDto = {
    id: histOrder2Id,
    slip_code: 'SGC-4J8N2Q',
    receipt_lookup_code: 'SGC-4J8N2Q',
    source: 'CUSTOMER_QR',
    table_code: 'T11',
    customer_name: 'Fajar Hidayat',
    order_status: 'COMPLETED',
    payment_status: 'PAID',
    payment_method: 'QR',
    coupon_id: COUPON_STARS20_ID,
    coupon_code_snapshot: 'STARS20',
    ...histTotals2,
    qris_wib_date: null,
    cancel_reason: null,
    expires_at: fourDaysAgoIso,
    paid_at: fourDaysAgoIso,
    created_at: fourDaysAgoIso,
    updated_at: fourDaysAgoIso,
    items: [histItem2],
    invoice: histInvoice2,
  };

  const histOrder3Id = '88888888-8888-4888-8888-888888888813';
  const histItem3: OrderItemDto = {
    id: '99999999-9999-4999-8999-999999999913',
    order_id: histOrder3Id,
    product_id: PROD_MATCHA_ID,
    category_name_snapshot: 'Non-Coffee',
    product_name_snapshot: 'Matcha Latte',
    unit_base_price_idr: 34_000,
    options_snapshot_json: [],
    unit_total_idr: 34_000,
    quantity: 2,
    line_subtotal_idr: 68_000,
    optional_request: 'Less ice, oat milk',
  };
  const histTotals3 = calculateOrderTotals(68_000, 0, 'CASH', true, DEFAULT_SERVICE_CHARGE_IDR);
  const histInvoice3: InvoiceDto = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13',
    order_id: histOrder3Id,
    invoice_number: `INV-${formatWibDateKey(new Date(twelveDaysAgoIso))}-7P3W6V`,
    receipt_lookup_code: 'SGC-7P3W6V',
    customer_name: 'Citra Dewi',
    table_code: 'T03',
    payment_method: 'CASH',
    subtotal_idr: histTotals3.subtotal_idr,
    discount_idr: histTotals3.discount_idr,
    service_charge_idr: histTotals3.service_charge_idr,
    net_product_sales_idr: histTotals3.subtotal_idr - histTotals3.discount_idr,
    tax_11_idr: histTotals3.tax_idr,
    rounding_nominal_idr: histTotals3.rounding_adjustment_idr,
    unique_payment_code_idr: 0,
    final_total_idr: histTotals3.final_total_idr,
    cash_received_idr: 80_000,
    cash_change_idr: 80_000 - histTotals3.final_total_idr,
    payment_reference: null,
    cashier_user_id: STAFF_CASHIER_ID,
    cashier_username: 'cashier',
    items_snapshot_json: [histItem3],
    issued_at: twelveDaysAgoIso,
  };
  const histOrder3: OrderDto = {
    id: histOrder3Id,
    slip_code: 'SGC-7P3W6V',
    receipt_lookup_code: 'SGC-7P3W6V',
    source: 'CASHIER_WALK_IN',
    table_code: 'COUNTER',
    customer_name: 'Citra Dewi',
    order_status: 'COMPLETED',
    payment_status: 'PAID',
    payment_method: 'CASH',
    coupon_id: null,
    coupon_code_snapshot: null,
    ...histTotals3,
    qris_wib_date: null,
    cancel_reason: null,
    expires_at: twelveDaysAgoIso,
    paid_at: twelveDaysAgoIso,
    created_at: twelveDaysAgoIso,
    updated_at: twelveDaysAgoIso,
    items: [histItem3],
    invoice: histInvoice3,
  };

  const oneDayAgoIso = new Date(Date.now() - 86_400_000).toISOString();
  const histOrder4Id = '88888888-8888-4888-8888-888888888815';
  const histItem4a: OrderItemDto = {
    id: '99999999-9999-4999-8999-999999999915',
    order_id: histOrder4Id,
    product_id: PROD_OAT_HAZELNUT_ID,
    category_name_snapshot: 'Coffee',
    product_name_snapshot: 'Iced Oat Hazelnut Latte',
    unit_base_price_idr: 38_000,
    options_snapshot_json: [],
    unit_total_idr: 38_000,
    quantity: 1,
    line_subtotal_idr: 38_000,
    optional_request: 'Less ice, oat milk',
  };
  const histItem4b: OrderItemDto = {
    id: '99999999-9999-4999-8999-999999999916',
    order_id: histOrder4Id,
    product_id: PROD_CROISSANT_ID,
    category_name_snapshot: 'Pastries',
    product_name_snapshot: 'Butter Croissant',
    unit_base_price_idr: 24_000,
    options_snapshot_json: [],
    unit_total_idr: 24_000,
    quantity: 1,
    line_subtotal_idr: 24_000,
    optional_request: 'Warm up croissant',
  };
  const histTotals4 = calculateOrderTotals(62_000, 0, 'QR', false, DEFAULT_SERVICE_CHARGE_IDR);
  const histInvoice4: InvoiceDto = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa15',
    order_id: histOrder4Id,
    invoice_number: `INV-${formatWibDateKey(new Date(oneDayAgoIso))}-3B6N8K`,
    receipt_lookup_code: 'SGC-3B6N8K',
    customer_name: 'Budi Santoso',
    table_code: 'T01',
    payment_method: 'QR',
    subtotal_idr: histTotals4.subtotal_idr,
    discount_idr: histTotals4.discount_idr,
    service_charge_idr: histTotals4.service_charge_idr,
    net_product_sales_idr: histTotals4.subtotal_idr - histTotals4.discount_idr,
    tax_11_idr: histTotals4.tax_idr,
    rounding_nominal_idr: histTotals4.rounding_adjustment_idr,
    unique_payment_code_idr: 0,
    final_total_idr: histTotals4.final_total_idr,
    cash_received_idr: null,
    cash_change_idr: null,
    payment_reference: 'QRIS-HIST-004',
    cashier_user_id: STAFF_CASHIER_ID,
    cashier_username: 'cashier',
    items_snapshot_json: [histItem4a, histItem4b],
    issued_at: oneDayAgoIso,
  };
  const histOrder4: OrderDto = {
    id: histOrder4Id,
    slip_code: 'SGC-3B6N8K',
    receipt_lookup_code: 'SGC-3B6N8K',
    source: 'CUSTOMER_QR',
    table_code: 'T01',
    customer_name: 'Budi Santoso',
    order_status: 'COMPLETED',
    payment_status: 'PAID',
    payment_method: 'QR',
    coupon_id: null,
    coupon_code_snapshot: null,
    ...histTotals4,
    qris_wib_date: null,
    cancel_reason: null,
    expires_at: oneDayAgoIso,
    paid_at: oneDayAgoIso,
    created_at: oneDayAgoIso,
    updated_at: oneDayAgoIso,
    items: [histItem4a, histItem4b],
    invoice: histInvoice4,
  };

  // Seed 1 auto-cancelled unpaid order so /admin/orders showcases SYSTEM 30-min auto-cancel audit trail
  const cancelledOrderId = '88888888-8888-4888-8888-888888888814';
  const cancelledItem: OrderItemDto = {
    id: '99999999-9999-4999-8999-999999999914',
    order_id: cancelledOrderId,
    product_id: PROD_AMERICANO_ID,
    category_name_snapshot: 'Coffee',
    product_name_snapshot: 'Americano',
    unit_base_price_idr: 25_000,
    options_snapshot_json: [],
    unit_total_idr: 25_000,
    quantity: 1,
    line_subtotal_idr: 25_000,
    optional_request: null,
  };
  const cancelledTotals = calculateOrderTotals(25_000, 0, 'QR', false, DEFAULT_SERVICE_CHARGE_IDR);
  const cancelledOrder: OrderDto = {
    id: cancelledOrderId,
    slip_code: 'SGC-9Z3X6B',
    receipt_lookup_code: 'SGC-9Z3X6B',
    source: 'CUSTOMER_QR',
    table_code: 'T14',
    customer_name: 'Riko',
    order_status: 'CANCELLED',
    payment_status: 'UNPAID',
    payment_method: 'QR',
    coupon_id: null,
    coupon_code_snapshot: null,
    ...cancelledTotals,
    qris_wib_date: null,
    cancel_reason: 'AUTO_CANCELLED_UNPAID_30M',
    expires_at: autoCancelledIso,
    paid_at: null,
    created_at: new Date(Date.now() - 120 * 60_000).toISOString(),
    updated_at: autoCancelledIso,
    items: [cancelledItem],
    invoice: null,
  };

  // Batch 2.5K: six older auto-cancelled unpaid orders (2026-10-01 .. 2026-10-06, WIB) so Admin Orders
  // spans two pages (10 per page) and Specific Date / From–To filters have distinct targets.
  const archivedCancelledOrders: OrderDto[] = ['A', 'B', 'C', 'D', 'E', 'F'].map((letter, idx) => {
    const orderId = `88888888-8888-4888-8888-8888888888${20 + idx}`;
    const createdIso = `2026-10-0${idx + 1}T03:00:00Z`;
    const cancelledAtIso = `2026-10-0${idx + 1}T03:30:00Z`;
    return {
      ...cancelledOrder,
      id: orderId,
      slip_code: `SGC-HISK${letter}Z`,
      receipt_lookup_code: `SGC-HISK${letter}Z`,
      customer_name: `Archive ${letter}`,
      expires_at: cancelledAtIso,
      created_at: createdIso,
      updated_at: cancelledAtIso,
      items: [
        {
          ...cancelledItem,
          id: `99999999-9999-4999-8999-9999999999${20 + idx}`,
          order_id: orderId,
        },
      ],
    };
  });

  const orderAuditLogs: OrderAuditLogDto[] = [
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
      order_id: paidOrderId,
      actor_type: 'GUEST',
      actor_user_id: null,
      actor_username: null,
      actor_full_name: 'Guest Customer',
      actor_role: null,
      action: 'ORDER_CREATED',
      before_snapshot_json: null,
      after_snapshot_json: { slip_code: 'SGC-8K4M9P', total_idr: paidTotals.pre_rounding_total_idr },
      metadata_json: { table_code: 'T04' },
      created_at: nowIso,
    },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03',
      order_id: paidOrderId,
      actor_type: 'STAFF',
      actor_user_id: STAFF_CASHIER_ID,
      actor_username: 'cashier',
      actor_full_name: 'Rina Kusuma',
      actor_role: 'CASHIER',
      action: 'ORDER_EDITED_BY_CASHIER',
      before_snapshot_json: {
        table_code: 'T04',
        subtotal_idr: 38_000,
        items: [{ name: 'Cappuccino Latte', qty: 1 }],
      },
      after_snapshot_json: {
        table_code: 'T04',
        subtotal_idr: 62_000,
        items: [
          { name: 'Cappuccino Latte', qty: 1 },
          { name: 'Butter Croissant', qty: 1 },
        ],
      },
      metadata_json: { note: 'Customer added Butter Croissant at counter' },
      created_at: nowIso,
    },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02',
      order_id: paidOrderId,
      actor_type: 'STAFF',
      actor_user_id: STAFF_CASHIER_ID,
      actor_username: 'cashier',
      actor_full_name: 'Rina Kusuma',
      actor_role: 'CASHIER',
      action: 'PAYMENT_VERIFIED',
      before_snapshot_json: { order_status: 'WAITING_PAYMENT' },
      after_snapshot_json: {
        order_status: 'PAID',
        receipt_lookup_code: 'SGC-8K4M9P',
        rounding_adjustment_idr: paidTotals.rounding_adjustment_idr,
      },
      metadata_json: { payment_method: 'CASH', dibuletin: true },
      created_at: nowIso,
    },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb05',
      order_id: completedOrderId,
      actor_type: 'GUEST',
      actor_user_id: null,
      actor_username: null,
      actor_full_name: 'Guest Customer',
      actor_role: null,
      action: 'ORDER_CREATED',
      before_snapshot_json: null,
      after_snapshot_json: { order_code: 'SGC-4M7P3Q', final_total_idr: completedTotals.final_total_idr },
      metadata_json: { table_code: 'T02', payment_method: 'QR' },
      created_at: nowIso,
    },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb06',
      order_id: completedOrderId,
      actor_type: 'STAFF',
      actor_user_id: STAFF_CASHIER_ID,
      actor_username: 'cashier',
      actor_full_name: 'Rina Kusuma',
      actor_role: 'CASHIER',
      action: 'ORDER_EDITED_BY_CASHIER',
      before_snapshot_json: {
        table_code: 'T02',
        subtotal_idr: 30_000,
        items: [{ name: 'Americano', qty: 1 }],
      },
      after_snapshot_json: {
        table_code: 'T02',
        subtotal_idr: 34_000,
        items: [{ name: 'Matcha Latte', qty: 1 }],
      },
      metadata_json: { note: 'Switched drink per guest request' },
      created_at: nowIso,
    },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb07',
      order_id: completedOrderId,
      actor_type: 'STAFF',
      actor_user_id: STAFF_CASHIER_ID,
      actor_username: 'cashier',
      actor_full_name: 'Rina Kusuma',
      actor_role: 'CASHIER',
      action: 'PAYMENT_VERIFIED',
      before_snapshot_json: { order_status: 'WAITING_PAYMENT' },
      after_snapshot_json: {
        order_status: 'PAID',
        receipt_lookup_code: 'SGC-4M7P3Q',
        invoice_number: completedInvoice.invoice_number,
        final_total_idr: completedTotals.final_total_idr,
      },
      metadata_json: { payment_method: 'QR', dibuletin: false },
      created_at: nowIso,
    },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb04',
      order_id: cancelledOrderId,
      actor_type: 'SYSTEM',
      actor_user_id: null,
      actor_username: 'system-worker',
      actor_full_name: 'System Worker',
      actor_role: 'SYSTEM',
      action: 'AUTO_CANCELLED_UNPAID_30M',
      before_snapshot_json: { order_status: 'WAITING_PAYMENT', payment_status: 'UNPAID' },
      after_snapshot_json: { order_status: 'CANCELLED', cancel_reason: 'AUTO_CANCELLED_UNPAID_30M' },
      metadata_json: { worker: 'unpaidAutoCancel' },
      created_at: autoCancelledIso,
    },
  ];

  const productAuditLogs: ProductAuditLogDto[] = [
    {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccc06',
      product_id: PROD_CAPPUCCINO_ID,
      actor_user_id: STAFF_ADMIN_ID,
      actor_username: 'admin',
      actor_full_name: 'Sari Wulandari',
      actor_role: 'ADMIN',
      action: 'PRODUCT_UPDATED',
      before_snapshot_json: { name: 'Cappuccino Latte', option_groups: [] },
      after_snapshot_json: {
        name: 'Cappuccino Latte',
        option_groups: [{ name: 'Temperature', options: [{ name: 'Hot' }, { name: 'Iced' }] }],
      },
      created_at: '2026-12-06T02:10:00Z',
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccc05',
      product_id: PROD_CAPPUCCINO_ID,
      actor_user_id: STAFF_ADMIN_ID,
      actor_username: 'admin',
      actor_full_name: 'Sari Wulandari',
      actor_role: 'ADMIN',
      action: 'PRODUCT_AVAILABILITY_TOGGLED',
      before_snapshot_json: { name: 'Cappuccino Latte', is_available: false },
      after_snapshot_json: { name: 'Cappuccino Latte', is_available: true },
      created_at: '2026-12-05T02:10:00Z',
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccc04',
      product_id: PROD_CAPPUCCINO_ID,
      actor_user_id: STAFF_ADMIN_ID,
      actor_username: 'admin',
      actor_full_name: 'Sari Wulandari',
      actor_role: 'ADMIN',
      action: 'PRODUCT_AVAILABILITY_TOGGLED',
      before_snapshot_json: { name: 'Cappuccino Latte', is_available: true },
      after_snapshot_json: { name: 'Cappuccino Latte', is_available: false },
      created_at: '2026-12-04T02:10:00Z',
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccc03',
      product_id: PROD_CAPPUCCINO_ID,
      actor_user_id: STAFF_DEV_ID,
      actor_username: 'developer',
      actor_full_name: 'Raka Pratama',
      actor_role: 'DEVELOPER',
      action: 'PRODUCT_UPDATED',
      before_snapshot_json: { name: 'Cappuccino Latte', category_name: 'Signature' },
      after_snapshot_json: { name: 'Cappuccino Latte', category_name: 'Coffee' },
      created_at: '2026-12-03T02:10:00Z',
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
      product_id: PROD_CAPPUCCINO_ID,
      actor_user_id: STAFF_ADMIN_ID,
      actor_username: 'admin',
      actor_full_name: 'Sari Wulandari',
      actor_role: 'ADMIN',
      action: 'PRODUCT_UPDATED',
      before_snapshot_json: { name: 'Cappuccino Latte', price_idr: 30_000 },
      after_snapshot_json: { name: 'Cappuccino Latte', price_idr: 32_000 },
      created_at: '2026-12-02T02:10:00Z',
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccc01',
      product_id: PROD_CAPPUCCINO_ID,
      actor_user_id: STAFF_ADMIN_ID,
      actor_username: 'admin',
      actor_full_name: 'Sari Wulandari',
      actor_role: 'ADMIN',
      action: 'PRODUCT_CREATED',
      before_snapshot_json: null,
      after_snapshot_json: { name: 'Cappuccino Latte', price_idr: 32_000, category_name: 'Coffee', is_available: true },
      created_at: '2026-12-01T02:10:00Z',
    },
  ];

  const staffAuditLogs: StaffAuditLogEntry[] = [
    {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddd01',
      staff_id: STAFF_CASHIER_ID,
      target_username: 'cashier',
      actor_user_id: STAFF_ADMIN_ID,
      actor_username: 'admin',
      actor_full_name: 'Sari Wulandari',
      actor_role: 'ADMIN',
      action: 'STAFF_EMAIL_OTP_VERIFIED',
      summary: 'Verified cashier account via 6-digit Email OTP.',
      created_at: '2026-12-01T02:00:00Z',
    },
    {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddd02',
      staff_id: STAFF_ADMIN_ID,
      target_username: 'admin',
      actor_user_id: STAFF_DEV_ID,
      actor_username: 'developer',
      actor_full_name: 'Raka Pratama',
      actor_role: 'DEVELOPER',
      action: 'STAFF_EMAIL_OTP_VERIFIED',
      summary: 'Verified admin account via 6-digit Email OTP.',
      created_at: '2026-12-01T01:55:00Z',
    },
    {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddd03',
      staff_id: STAFF_CASHIER_ID,
      target_username: 'cashier',
      actor_user_id: STAFF_ADMIN_ID,
      actor_username: 'admin',
      actor_full_name: 'Sari Wulandari',
      actor_role: 'ADMIN',
      action: 'STAFF_STATUS_CHANGED',
      summary: 'Updated cashier status from ACTIVE to DEACTIVATED.',
      created_at: '2026-11-20T03:00:00Z',
    },
    {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddd04',
      staff_id: STAFF_CASHIER_ID,
      target_username: 'cashier',
      actor_user_id: STAFF_ADMIN_ID,
      actor_username: 'admin',
      actor_full_name: 'Sari Wulandari',
      actor_role: 'ADMIN',
      action: 'STAFF_STATUS_CHANGED',
      summary: 'Updated cashier status from DEACTIVATED to ACTIVE.',
      created_at: '2026-11-21T03:00:00Z',
    },
    {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddd05',
      staff_id: STAFF_CASHIER_ID,
      target_username: 'cashier',
      actor_user_id: STAFF_DEV_ID,
      actor_username: 'developer',
      actor_full_name: 'Raka Pratama',
      actor_role: 'DEVELOPER',
      action: 'STAFF_PASSWORD_RESET',
      summary: 'Reset password for cashier (CASHIER).',
      created_at: '2026-11-22T03:00:00Z',
    },
  ];
  const salesExportLogs: SalesExportLogDto[] = [
    {
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01',
      actor_user_id: STAFF_DEV_ID,
      actor_username: 'developer',
      actor_full_name: 'Raka Pratama',
      period: 'CUSTOM',
      filter_snapshot_json: {
        format: 'PDF',
        date_mode: 'DATE_RANGE',
        payment_method: 'ALL',
        date_from_wib: '2026-12-02',
        date_to_wib: '2026-12-05',
      },
      invoice_count: 4,
      total_revenue_idr: 290_500,
      total_rounding_nominal_idr: 500,
      exported_at: '2026-12-05T10:00:00Z',
    },
    {
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02',
      actor_user_id: STAFF_ADMIN_ID,
      actor_username: 'admin',
      actor_full_name: 'Sari Wulandari',
      period: 'CUSTOM',
      filter_snapshot_json: {
        format: 'XLSX',
        date_mode: 'SPECIFIC_DATE',
        payment_method: 'ALL',
        date_from_wib: '2026-11-21',
        date_to_wib: '2026-11-21',
      },
      invoice_count: 2,
      total_revenue_idr: 120_000,
      total_rounding_nominal_idr: 0,
      exported_at: '2026-11-21T10:00:00Z',
    },
  ];
  return {
    storeSettings: {
      service_charge_idr: DEFAULT_SERVICE_CHARGE_IDR,
      qr_base_url: null,
      updated_by: STAFF_ADMIN_ID,
      updated_at: nowIso,
    },
    categories,
    products,
    tables,
    coupons,
    staffUsers,
    staffPasswords,
    staffOtps: {},
    staffTotpSecrets,
    staffBackupCodes: {},
    totpChallenges: {},
    adminTotpSetups: {},
    totpFailedAttempts: {},
    currentStaffId: null,
    orders: [
      waitingOrder,
      waitingCouponOrder,
      paidOrder,
      completedOrder,
      cancelledOrder,
      ...archivedCancelledOrders,
      histOrder4,
      histOrder1,
      histOrder2,
      histOrder3,
    ],
    invoices: [paidInvoice, completedInvoice, histInvoice4, histInvoice1, histInvoice2, histInvoice3],
    orderAuditLogs,
    productAuditLogs,
    staffAuditLogs,
    salesExportLogs,
    idempotencyOrderIds: {},
    activeGuestUnpaidCount: 0,
    failedLookupCount: 0,
  };
}

const MOCK_SESSION_KEY = 'starsglu_mock_staff_id';

function readPersistedStaffId(): string | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage.getItem(MOCK_SESSION_KEY) : null;
  } catch {
    return null;
  }
}

function writePersistedStaffId(staffId: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (staffId) {
      window.sessionStorage.setItem(MOCK_SESSION_KEY, staffId);
    } else {
      window.sessionStorage.removeItem(MOCK_SESSION_KEY);
    }
  } catch {
    // Ignore storage restriction
  }
}

let db: MockDbState = {
  ...createSeedState(),
  currentStaffId: readPersistedStaffId(),
};

export function getMockDb(): MockDbState {
  return db;
}

export function resetMockDb(): void {
  writePersistedStaffId(null);
  db = createSeedState();
}

export function setAuthenticatedStaffId(staffId: string | null): void {
  db.currentStaffId = staffId;
  writePersistedStaffId(staffId);
}

export function getAuthenticatedStaff(): StaffUserDto | null {
  const effectiveId = db.currentStaffId ?? readPersistedStaffId();
  if (!effectiveId) return null;
  db.currentStaffId = effectiveId;
  const user = db.staffUsers.find((u) => u.id === effectiveId);
  if (!user || user.status !== 'ACTIVE') return null;
  return user;
}

export function validateCartStock(
  items: Array<{ product_id: string; option_ids?: string[] }>,
): UnavailableItem[] {
  const unavailable: UnavailableItem[] = [];
  for (const item of items) {
    const product = db.products.find((p) => p.id === item.product_id && p.archived_at === null);
    if (!product || !product.is_available) {
      unavailable.push({
        product_id: item.product_id,
        product_name: product?.name ?? 'Unknown product',
        reason: 'Out of Stock',
      });
      continue;
    }

    if (item.option_ids?.length) {
      const allOptions = product.option_groups.flatMap((g) => g.options);
      for (const optId of item.option_ids) {
        const option = allOptions.find((o) => o.id === optId);
        if (!option || !option.is_available) {
          unavailable.push({
            product_id: product.id,
            product_name: product.name,
            reason: option ? `${option.name} is unavailable` : 'Selected option unavailable',
          });
          break;
        }
      }
    }
  }
  return unavailable;
}

function resolveOrderItems(
  orderId: string,
  itemInputs: OrderItemInput[],
):
  | { items: OrderItemDto[]; subtotalIdr: number; cartItems: CouponConditionCartItem[] }
  | { errorCode: string; message: string } {
  const resolved: OrderItemDto[] = [];
  const cartItems: CouponConditionCartItem[] = [];
  let subtotalIdr = 0;

  for (const input of itemInputs) {
    const product = db.products.find((p) => p.id === input.product_id && p.archived_at === null);
    if (!product) {
      return { errorCode: 'PRODUCT_NOT_FOUND', message: 'Selected product no longer exists' };
    }

    const optionsSnapshot: OrderItemDto['options_snapshot_json'] = [];
    let optionDeltaSum = 0;

    for (const group of product.option_groups) {
      for (const opt of group.options) {
        if (input.option_ids.includes(opt.id)) {
          optionsSnapshot.push({
            group_name: group.name,
            option_id: opt.id,
            option_name: opt.name,
            price_delta_idr: opt.price_delta_idr,
          });
          optionDeltaSum += opt.price_delta_idr;
        }
      }
    }

    const unitTotalIdr = product.price_idr + optionDeltaSum;
    const lineSubtotalIdr = unitTotalIdr * input.quantity;
    subtotalIdr += lineSubtotalIdr;

    resolved.push({
      id: crypto.randomUUID(),
      order_id: orderId,
      product_id: product.id,
      category_name_snapshot: product.category_name ?? 'Menu',
      product_name_snapshot: product.name,
      unit_base_price_idr: product.price_idr,
      options_snapshot_json: optionsSnapshot,
      unit_total_idr: unitTotalIdr,
      quantity: input.quantity,
      line_subtotal_idr: lineSubtotalIdr,
      optional_request: input.optional_request?.trim() || null,
    });
    cartItems.push({
      product_id: product.id,
      category_id: product.category_id,
      category_name: product.category_name ?? 'Menu',
      quantity: input.quantity,
    });
  }

  return { items: resolved, subtotalIdr, cartItems };
}

function allocateMockQrisUniqueCode(qrisWibDate: string): number | null {
  const used = new Set<number>();
  for (const order of db.orders) {
    if (
      order.qris_wib_date === qrisWibDate &&
      order.payment_method === 'QR' &&
      order.unique_payment_code_idr > 0 &&
      order.order_status !== 'CANCELLED'
    ) {
      used.add(order.unique_payment_code_idr);
    }
  }
  const available: number[] = [];
  for (let code = QRIS_UNIQUE_CODE_MIN; code <= QRIS_UNIQUE_CODE_MAX; code += 1) {
    if (!used.has(code)) {
      available.push(code);
    }
  }
  if (available.length === 0) return null;
  const randomBytes = new Uint32Array(1);
  crypto.getRandomValues(randomBytes);
  return available[randomBytes[0]! % available.length]!;
}

export function createMockOrder(
  payload: CreateOrderRequest,
  source: 'CUSTOMER_QR' | 'CASHIER_WALK_IN',
  idempotencyKey?: string | null,
):
  | { ok: true; order: OrderDto }
  | { ok: false; status: number; code: string; message: string; details?: Record<string, unknown> } {
  if (idempotencyKey && db.idempotencyOrderIds[idempotencyKey]) {
    const existing = db.orders.find((o) => o.id === db.idempotencyOrderIds[idempotencyKey]);
    if (existing) return { ok: true, order: existing };
  }

  if (source === 'CUSTOMER_QR' && db.activeGuestUnpaidCount >= 2) {
    return {
      ok: false,
      status: 429,
      code: 'MAX_UNPAID_ORDERS_REACHED',
      message: 'Maximum of 2 active unpaid orders reached. Please settle an existing order first.',
    };
  }

  const requestedTable = payload.table_code.trim().toUpperCase();
  const tableMatch = db.tables.find((t) => t.table_code === requestedTable && t.is_active);
  if (
    !tableMatch ||
    (source === 'CUSTOMER_QR' && (requestedTable === 'COUNTER' || requestedTable === 'TAKE_AWAY'))
  ) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_TABLE_CODE',
      message: 'Selected table is invalid or inactive.',
    };
  }

  const unavailable = validateCartStock(payload.items);
  if (unavailable.length > 0) {
    return {
      ok: false,
      status: 409,
      code: 'ITEM_SOLD_OUT',
      message: 'One or more items in your cart are currently out of stock.',
      details: { unavailable_items: unavailable },
    };
  }

  const orderId = crypto.randomUUID();
  const built = resolveOrderItems(orderId, payload.items);
  if ('errorCode' in built) {
    return { ok: false, status: 400, code: built.errorCode, message: built.message };
  }

  let coupon: CouponDto | null = null;
  if (payload.coupon_code) {
    const normalizedCode = payload.coupon_code.trim().toUpperCase();
    coupon = db.coupons.find((c) => c.code === normalizedCode && c.is_active) ?? null;
    if (!coupon) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_COUPON',
        message: 'Coupon code is invalid or inactive.',
      };
    }
    if (built.subtotalIdr < coupon.min_subtotal_idr) {
      return {
        ok: false,
        status: 400,
        code: 'COUPON_MIN_SUBTOTAL_NOT_MET',
        message: `Minimum subtotal for ${coupon.code} is ${coupon.min_subtotal_idr} IDR.`,
      };
    }
    const condEval = evaluateCouponConditions(coupon.conditions_json, built.cartItems);
    if (!condEval.eligible) {
      const summary = condEval.unmet_conditions
        .map((u) => `min ${u.required_qty}x ${u.target_label} (have ${u.current_qty})`)
        .join(', ');
      return {
        ok: false,
        status: 400,
        code: 'COUPON_CONDITIONS_NOT_MET',
        message: `Coupon ${coupon.code} requires: ${summary}.`,
        details: { unmet_conditions: condEval.unmet_conditions },
      };
    }
    if (coupon.max_uses !== null && coupon.used_count >= coupon.max_uses) {
      return {
        ok: false,
        status: 409,
        code: 'COUPON_QUOTA_EXHAUSTED',
        message: `Coupon ${coupon.code} has reached its usage limit.`,
      };
    }
    coupon.used_count += 1;
  }

  const nowIso = new Date().toISOString();
  const qrisWibDate = payload.payment_method === 'QR' ? toWibIsoDate(nowIso) : null;
  let uniquePaymentCodeIdr = 0;
  if (payload.payment_method === 'QR' && qrisWibDate) {
    const allocated = allocateMockQrisUniqueCode(qrisWibDate);
    if (allocated === null) {
      return {
        ok: false,
        status: 409,
        code: 'QRIS_UNIQUE_CODE_EXHAUSTED',
        message: 'All daily QRIS unique payment codes (001–199) are currently in use.',
      };
    }
    uniquePaymentCodeIdr = allocated;
  }

  const discountIdr = calculateCouponDiscountIdr(built.subtotalIdr, coupon);
  const totals = calculateOrderTotals(
    built.subtotalIdr,
    discountIdr,
    payload.payment_method,
    false,
    db.storeSettings.service_charge_idr,
    uniquePaymentCodeIdr,
  );
  const orderCode = generateMockOrderCode();

  const order: OrderDto = {
    id: orderId,
    slip_code: orderCode,
    receipt_lookup_code: orderCode,
    source,
    table_code: payload.table_code.trim().toUpperCase(),
    customer_name: payload.customer_name.trim(),
    order_status: 'WAITING_PAYMENT',
    payment_status: 'UNPAID',
    payment_method: payload.payment_method,
    coupon_id: coupon?.id ?? null,
    coupon_code_snapshot: coupon?.code ?? null,
    ...totals,
    qris_wib_date: qrisWibDate,
    cancel_reason: null,
    expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    paid_at: null,
    created_at: nowIso,
    updated_at: nowIso,
    items: built.items,
    invoice: null,
  };

  db.orders.unshift(order);
  if (source === 'CUSTOMER_QR') {
    db.activeGuestUnpaidCount += 1;
  }
  if (idempotencyKey) {
    db.idempotencyOrderIds[idempotencyKey] = order.id;
  }

  const actor = getAuthenticatedStaff();
  db.orderAuditLogs.push({
    id: crypto.randomUUID(),
    order_id: order.id,
    actor_type: source === 'CASHIER_WALK_IN' ? 'STAFF' : 'GUEST',
    actor_user_id: source === 'CASHIER_WALK_IN' ? (actor?.id ?? null) : null,
    actor_username: source === 'CASHIER_WALK_IN' ? (actor?.username ?? null) : null,
    actor_full_name: source === 'CASHIER_WALK_IN' ? (actor?.full_name ?? 'Staff') : 'Guest Customer',
    actor_role: source === 'CASHIER_WALK_IN' ? (actor?.role ?? null) : null,
    action: 'ORDER_CREATED',
    before_snapshot_json: null,
    after_snapshot_json: {
      slip_code: order.slip_code,
      items_count: order.items.length,
      final_total_idr: order.final_total_idr,
    },
    metadata_json: { source, table_code: order.table_code },
    created_at: nowIso,
  });

  return { ok: true, order };
}

export function updateMockUnpaidOrderItems(
  orderId: string,
  payload: UpdateOrderItemsRequest,
  actor: StaffUserDto,
):
  | { ok: true; order: OrderDto }
  | { ok: false; status: number; code: string; message: string; details?: Record<string, unknown> } {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) {
    return { ok: false, status: 404, code: 'ORDER_NOT_FOUND', message: 'Order not found' };
  }
  if (order.payment_status !== 'UNPAID' || order.order_status !== 'WAITING_PAYMENT') {
    return {
      ok: false,
      status: 409,
      code: 'ORDER_IMMUTABLE',
      message: 'Paid or closed orders cannot be edited.',
    };
  }
  if (payload.items.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'EMPTY_ORDER_ITEMS',
      message: 'Order must contain at least one item.',
    };
  }

  const built = resolveOrderItems(order.id, payload.items);
  if ('errorCode' in built) {
    return { ok: false, status: 400, code: built.errorCode, message: built.message };
  }

  const beforeSnapshot = {
    table_code: order.table_code,
    customer_name: order.customer_name,
    coupon_code: order.coupon_code_snapshot,
    subtotal_idr: order.subtotal_idr,
    items: order.items.map((i) => ({ name: i.product_name_snapshot, qty: i.quantity })),
  };

  let couponDetachedReason: string | null = null;
  let activeCoupon: CouponDto | null = order.coupon_id
    ? (db.coupons.find((c) => c.id === order.coupon_id) ?? null)
    : null;

  if (payload.coupon_code !== undefined) {
    if (activeCoupon && activeCoupon.code !== payload.coupon_code) {
      activeCoupon.used_count = Math.max(0, activeCoupon.used_count - 1);
      activeCoupon = null;
    }
    if (payload.coupon_code) {
      const candidate =
        db.coupons.find((c) => c.code === payload.coupon_code?.toUpperCase() && c.is_active) ??
        null;
      if (candidate && candidate.id !== activeCoupon?.id) {
        if (built.subtotalIdr < candidate.min_subtotal_idr) {
          return {
            ok: false,
            status: 400,
            code: 'COUPON_MIN_SUBTOTAL_NOT_MET',
            message: `Minimum subtotal for ${candidate.code} is ${candidate.min_subtotal_idr} IDR.`,
          };
        }
        const condEval = evaluateCouponConditions(candidate.conditions_json, built.cartItems);
        if (!condEval.eligible) {
          const summary = condEval.unmet_conditions
            .map((u) => `min ${u.required_qty}x ${u.target_label} (have ${u.current_qty})`)
            .join(', ');
          return {
            ok: false,
            status: 400,
            code: 'COUPON_CONDITIONS_NOT_MET',
            message: `Coupon ${candidate.code} requires: ${summary}.`,
            details: { unmet_conditions: condEval.unmet_conditions },
          };
        }
        if (candidate.max_uses !== null && candidate.used_count >= candidate.max_uses) {
          return {
            ok: false,
            status: 409,
            code: 'COUPON_QUOTA_EXHAUSTED',
            message: 'Coupon quota exhausted.',
          };
        }
        candidate.used_count += 1;
        activeCoupon = candidate;
      }
    }
  }

  if (activeCoupon) {
    const condEval = evaluateCouponConditions(activeCoupon.conditions_json, built.cartItems);
    if (built.subtotalIdr < activeCoupon.min_subtotal_idr) {
      activeCoupon.used_count = Math.max(0, activeCoupon.used_count - 1);
      couponDetachedReason = `Coupon ${activeCoupon.code} detached: edited subtotal fell below minimum spend.`;
      activeCoupon = null;
    } else if (!condEval.eligible) {
      activeCoupon.used_count = Math.max(0, activeCoupon.used_count - 1);
      const missingLabels = condEval.unmet_conditions
        .map((u) => `min ${u.required_qty}x ${u.target_label}`)
        .join(', ');
      couponDetachedReason = `Coupon ${activeCoupon.code} detached: order no longer meets requirements (${missingLabels}).`;
      activeCoupon = null;
    }
  }

  const discountIdr = calculateCouponDiscountIdr(built.subtotalIdr, activeCoupon);
  const totals = calculateOrderTotals(
    built.subtotalIdr,
    discountIdr,
    order.payment_method,
    false,
    order.service_charge_idr,
    order.payment_method === 'QR' ? order.unique_payment_code_idr : 0,
  );
  const nowIso = new Date().toISOString();

  order.table_code = payload.table_code?.trim().toUpperCase() ?? order.table_code;
  order.customer_name = payload.customer_name?.trim() ?? order.customer_name;
  order.coupon_id = activeCoupon?.id ?? null;
  order.coupon_code_snapshot = activeCoupon?.code ?? null;
  order.items = built.items;
  order.subtotal_idr = totals.subtotal_idr;
  order.discount_idr = totals.discount_idr;
  order.service_charge_idr = totals.service_charge_idr;
  order.taxable_idr = totals.taxable_idr;
  order.tax_idr = totals.tax_idr;
  order.pre_rounding_total_idr = totals.pre_rounding_total_idr;
  order.rounding_adjustment_idr = totals.rounding_adjustment_idr;
  order.unique_payment_code_idr = totals.unique_payment_code_idr;
  order.total_payable_idr = totals.total_payable_idr;
  order.final_total_idr = totals.final_total_idr;
  order.updated_at = nowIso;
  order.coupon_detached_reason = couponDetachedReason;

  db.orderAuditLogs.push({
    id: crypto.randomUUID(),
    order_id: order.id,
    actor_type: 'STAFF',
    actor_user_id: actor.id,
    actor_username: actor.username,
    actor_full_name: actor.full_name,
    actor_role: actor.role,
    action: 'ORDER_EDITED_BY_CASHIER',
    before_snapshot_json: beforeSnapshot,
    after_snapshot_json: {
      table_code: order.table_code,
      customer_name: order.customer_name,
      coupon_code: order.coupon_code_snapshot,
      subtotal_idr: order.subtotal_idr,
      items: order.items.map((i) => ({ name: i.product_name_snapshot, qty: i.quantity })),
    },
    metadata_json: couponDetachedReason ? { coupon_detached_reason: couponDetachedReason } : null,
    created_at: nowIso,
  });

  return { ok: true, order };
}

export function verifyMockOrderPayment(
  orderId: string,
  payload: VerifyPaymentRequest,
  actor: StaffUserDto,
):
  | { ok: true; data: VerifyPaymentResponse }
  | { ok: false; status: number; code: string; message: string } {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) {
    return { ok: false, status: 404, code: 'ORDER_NOT_FOUND', message: 'Order not found' };
  }
  if (order.payment_status === 'PAID') {
    return {
      ok: false,
      status: 409,
      code: 'ALREADY_PAID',
      message: 'This order has already been paid.',
    };
  }
  if (order.order_status !== 'WAITING_PAYMENT') {
    return {
      ok: false,
      status: 409,
      code: 'ORDER_IMMUTABLE',
      message: 'Only WAITING_PAYMENT orders can be settled.',
    };
  }
  if (!payload.availability_confirmed) {
    return {
      ok: false,
      status: 400,
      code: 'AVAILABILITY_CONFIRMATION_REQUIRED',
      message: 'Face-to-face item availability confirmation is required.',
    };
  }

  const applyRounding =
    payload.confirmed_payment_method === 'CASH' ? payload.apply_cash_rounding : false;
  const effectiveUniqueCode =
    payload.confirmed_payment_method === 'QR' ? order.unique_payment_code_idr : 0;
  const totals = calculateOrderTotals(
    order.subtotal_idr,
    order.discount_idr,
    payload.confirmed_payment_method,
    applyRounding,
    order.service_charge_idr,
    effectiveUniqueCode,
  );

  let cashReceived: number | null = null;
  let cashChange: number | null = null;
  if (payload.confirmed_payment_method === 'CASH') {
    if (
      payload.cash_received_idr === null ||
      payload.cash_received_idr < totals.final_total_idr
    ) {
      return {
        ok: false,
        status: 400,
        code: 'INSUFFICIENT_CASH',
        message: 'Cash received must be greater than or equal to the final total.',
      };
    }
    cashReceived = payload.cash_received_idr;
    cashChange = calculateCashChangeDenominations(cashReceived, totals.final_total_idr).change_idr;
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const receiptLookupCode = order.receipt_lookup_code ?? generateMockOrderCode();
  const invoiceNumber = `INV-${formatWibDateKey(now)}-${randomFromAlphabet(6)}`;

  const invoice: InvoiceDto = {
    id: crypto.randomUUID(),
    order_id: order.id,
    invoice_number: invoiceNumber,
    receipt_lookup_code: receiptLookupCode,
    customer_name: order.customer_name,
    table_code: order.table_code,
    payment_method: payload.confirmed_payment_method,
    subtotal_idr: totals.subtotal_idr,
    discount_idr: totals.discount_idr,
    service_charge_idr: totals.service_charge_idr,
    net_product_sales_idr: totals.subtotal_idr - totals.discount_idr,
    tax_11_idr: totals.tax_idr,
    rounding_nominal_idr: totals.rounding_adjustment_idr,
    unique_payment_code_idr: totals.unique_payment_code_idr,
    final_total_idr: totals.final_total_idr,
    cash_received_idr: cashReceived,
    cash_change_idr: cashChange,
    payment_reference: payload.payment_reference ?? null,
    cashier_user_id: actor.id,
    cashier_username: actor.username,
    items_snapshot_json: order.items,
    issued_at: nowIso,
  };

  if (order.source === 'CUSTOMER_QR' && db.activeGuestUnpaidCount > 0) {
    db.activeGuestUnpaidCount -= 1;
  }

  order.payment_method = payload.confirmed_payment_method;
  order.payment_status = 'PAID';
  order.order_status = 'PAID';
  order.receipt_lookup_code = receiptLookupCode;
  order.rounding_adjustment_idr = totals.rounding_adjustment_idr;
  order.unique_payment_code_idr = totals.unique_payment_code_idr;
  order.qris_wib_date = totals.unique_payment_code_idr > 0 ? order.qris_wib_date : null;
  order.total_payable_idr = totals.total_payable_idr;
  order.final_total_idr = totals.final_total_idr;
  order.paid_at = nowIso;
  order.updated_at = nowIso;
  order.invoice = invoice;

  db.invoices.unshift(invoice);
  db.orderAuditLogs.push({
    id: crypto.randomUUID(),
    order_id: order.id,
    actor_type: 'STAFF',
    actor_user_id: actor.id,
    actor_username: actor.username,
    actor_full_name: actor.full_name,
    actor_role: actor.role,
    action: 'PAYMENT_VERIFIED',
    before_snapshot_json: { order_status: 'WAITING_PAYMENT', payment_status: 'UNPAID' },
    after_snapshot_json: {
      order_status: 'PAID',
      receipt_lookup_code: receiptLookupCode,
      invoice_number: invoiceNumber,
      rounding_adjustment_idr: totals.rounding_adjustment_idr,
      final_total_idr: totals.final_total_idr,
    },
    metadata_json: {
      payment_method: payload.confirmed_payment_method,
      dibuletin: applyRounding,
    },
    created_at: nowIso,
  });

  return { ok: true, data: { order, invoice } };
}

export function transitionMockOrderStatus(
  orderId: string,
  payload: UpdateOrderStatusRequest,
  actor: StaffUserDto,
):
  | { ok: true; order: OrderDto }
  | { ok: false; status: number; code: string; message: string } {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) {
    return { ok: false, status: 404, code: 'ORDER_NOT_FOUND', message: 'Order not found' };
  }

  const prevStatus = order.order_status;
  if (payload.order_status === 'CANCELLED') {
    if (order.payment_status !== 'UNPAID') {
      return {
        ok: false,
        status: 409,
        code: 'ORDER_IMMUTABLE',
        message: 'Paid orders cannot be cancelled.',
      };
    }
    if (order.coupon_id) {
      const coupon = db.coupons.find((c) => c.id === order.coupon_id);
      if (coupon) coupon.used_count = Math.max(0, coupon.used_count - 1);
    }
    if (order.source === 'CUSTOMER_QR' && db.activeGuestUnpaidCount > 0) {
      db.activeGuestUnpaidCount -= 1;
    }
    order.order_status = 'CANCELLED';
    order.cancel_reason = payload.cancel_reason ?? 'Cancelled by Cashier';
  } else {
    if (order.payment_status === 'UNPAID') {
      return {
        ok: false,
        status: 409,
        code: 'PAYMENT_REQUIRED',
        message: 'Order must be paid before advancing kitchen fulfillment status.',
      };
    }
    order.order_status = payload.order_status;
  }

  const nowIso = new Date().toISOString();
  order.updated_at = nowIso;

  db.orderAuditLogs.push({
    id: crypto.randomUUID(),
    order_id: order.id,
    actor_type: 'STAFF',
    actor_user_id: actor.id,
    actor_username: actor.username,
    actor_full_name: actor.full_name,
    actor_role: actor.role,
    action: payload.order_status === 'CANCELLED' ? 'ORDER_CANCELLED' : 'ORDER_STATUS_CHANGED',
    before_snapshot_json: { order_status: prevStatus },
    after_snapshot_json: {
      order_status: order.order_status,
      cancel_reason: order.cancel_reason,
    },
    metadata_json: null,
    created_at: nowIso,
  });

  return { ok: true, order };
}

export function toggleMockProductAvailability(
  productId: string,
  isAvailable: boolean,
  actor?: StaffUserDto | null,
): ProductDto | null {
  const product = db.products.find((p) => p.id === productId && p.archived_at === null);
  if (!product) return null;

  const prev = product.is_available;
  product.is_available = isAvailable;

  const effectiveActor = actor ?? db.staffUsers[1];
  if (effectiveActor) {
    db.productAuditLogs.push({
      id: crypto.randomUUID(),
      product_id: product.id,
      actor_user_id: effectiveActor.id,
      actor_username: effectiveActor.username,
      actor_full_name: effectiveActor.full_name,
      actor_role: effectiveActor.role,
      action: 'PRODUCT_AVAILABILITY_TOGGLED',
      before_snapshot_json: { name: product.name, is_available: prev },
      after_snapshot_json: { name: product.name, is_available: isAvailable },
      created_at: new Date().toISOString(),
    });
  }
  return product;
}

function toWibIsoDate(isoOrDate: string | Date): string {
  const key = formatWibDateKey(typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate);
  return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
}

function addWibDays(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + delta));
  return dt.toISOString().slice(0, 10);
}

export function computeDashboardSummary(
  range: DashboardRange,
  customDateFrom?: string | null,
  customDateTo?: string | null,
): DashboardResponse {
  const todayWib = toWibIsoDate(new Date());
  let fromWib = todayWib;
  let toWib = todayWib;

  if (range === 'today') {
    fromWib = todayWib;
    toWib = todayWib;
  } else if (range === '7d') {
    fromWib = addWibDays(todayWib, -6);
  } else if (range === '30d') {
    fromWib = addWibDays(todayWib, -29);
  } else if (range === 'custom') {
    fromWib = customDateFrom || todayWib;
    toWib = customDateTo || fromWib;
  } else {
    fromWib = addWibDays(todayWib, -365);
  }

  const scopedInvoices = db.invoices.filter((inv) => {
    const invDate = toWibIsoDate(inv.issued_at);
    return invDate >= fromWib && invDate <= toWib;
  });

  const categoryMap = new Map<string, number>();
  const topProductsMap = new Map<string, TopProductSales>();
  const seriesMap = new Map<string, { total_revenue_idr: number; rounding_nominal_idr: number }>();

  if (range === 'today') {
    seriesMap.set(todayWib, { total_revenue_idr: 0, rounding_nominal_idr: 0 });
  } else if (range === 'custom') {
    const startMs = Date.parse(`${fromWib}T00:00:00Z`);
    const endMs = Date.parse(`${toWib}T00:00:00Z`);
    const spanDays = Math.min(31, Math.max(0, Math.round((endMs - startMs) / 86_400_000)));
    for (let i = 0; i <= spanDays; i += 1) {
      seriesMap.set(addWibDays(fromWib, i), { total_revenue_idr: 0, rounding_nominal_idr: 0 });
    }
  } else {
    const bucketCount = range === '7d' ? 7 : range === '30d' ? 10 : 6;
    for (let i = bucketCount - 1; i >= 0; i -= 1) {
      const label = addWibDays(todayWib, -i);
      seriesMap.set(label, { total_revenue_idr: 0, rounding_nominal_idr: 0 });
    }
  }

  let netShopRevenueIdr = 0;
  let totalServiceChargeIdr = 0;
  let totalTax11Idr = 0;
  let totalRoundingIdr = 0;
  let totalUniquePaymentCodeIdr = 0;
  let grossCollectedIdr = 0;

  for (const inv of scopedInvoices) {
    const invShopRevenue =
      inv.net_product_sales_idr + inv.service_charge_idr + inv.rounding_nominal_idr;
    netShopRevenueIdr += invShopRevenue;
    totalServiceChargeIdr += inv.service_charge_idr;
    totalTax11Idr += inv.tax_11_idr;
    totalRoundingIdr += inv.rounding_nominal_idr;
    totalUniquePaymentCodeIdr += inv.unique_payment_code_idr ?? 0;
    grossCollectedIdr += inv.final_total_idr;

    const invDate = toWibIsoDate(inv.issued_at);
    const existingPoint = seriesMap.get(invDate) ?? {
      total_revenue_idr: 0,
      rounding_nominal_idr: 0,
    };
    existingPoint.total_revenue_idr += invShopRevenue;
    existingPoint.rounding_nominal_idr += inv.rounding_nominal_idr;
    seriesMap.set(invDate, existingPoint);

    for (const item of inv.items_snapshot_json) {
      const catName = item.category_name_snapshot || 'Other';
      categoryMap.set(catName, (categoryMap.get(catName) ?? 0) + item.line_subtotal_idr);

      const existing = topProductsMap.get(item.product_id);
      if (existing) {
        existing.units_sold += item.quantity;
        existing.revenue_idr += item.line_subtotal_idr;
      } else {
        topProductsMap.set(item.product_id, {
          product_id: item.product_id,
          product_name: item.product_name_snapshot,
          units_sold: item.quantity,
          revenue_idr: item.line_subtotal_idr,
        });
      }
    }
  }

  const revenueByCategory: RevenueByCategoryItem[] = Array.from(categoryMap.entries()).map(
    ([category_name, amount_idr]) => ({ category_name, amount_idr }),
  );
  // Dedicated Service Charge & Rounding Nominal category rows
  revenueByCategory.push(
    {
      category_name: 'Service Charge',
      amount_idr: totalServiceChargeIdr,
    },
    {
      category_name: 'Rounding Nominal',
      amount_idr: totalRoundingIdr,
    },
  );

  const revenueSeries: RevenueSeriesPoint[] = Array.from(seriesMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date_wib, vals]) => ({
      date_wib,
      total_revenue_idr: vals.total_revenue_idr,
      rounding_nominal_idr: vals.rounding_nominal_idr,
    }));

  const topProducts = Array.from(topProductsMap.values())
    .sort((a, b) => b.revenue_idr - a.revenue_idr)
    .slice(0, 5);

  return {
    range,
    date_from_wib: fromWib,
    date_to_wib: toWib,
    total_revenue_idr: netShopRevenueIdr,
    net_shop_revenue_idr: netShopRevenueIdr,
    total_service_charge_idr: totalServiceChargeIdr,
    total_tax_11_idr: totalTax11Idr,
    total_rounding_nominal_idr: totalRoundingIdr,
    total_unique_payment_code_idr: totalUniquePaymentCodeIdr,
    gross_collected_idr: grossCollectedIdr,
    service_charge_idr: db.storeSettings.service_charge_idr,
    total_products: db.products.filter((p) => p.archived_at === null).length,
    all_time_completed_orders: db.orders.filter(
      (o) => o.order_status === 'COMPLETED' || o.payment_status === 'PAID',
    ).length,
    revenue_series: revenueSeries,
    revenue_by_category: revenueByCategory,
    top_products: topProducts,
    recent_orders: db.orders
      .filter((o) => o.order_status === 'COMPLETED' || o.order_status === 'CANCELLED')
      .slice(0, 10),
  };
}

export function computeSalesSummary(
  period: SalesPeriod,
  paymentMethodFilter?: string | null,
  couponCodeFilter?: string | null,
  specificDate?: string | null,
  dateFrom?: string | null,
  dateTo?: string | null,
): SalesSummaryResponse {
  const now = new Date();
  const wibToday = toWibIsoDate(now);
  const todayKey = formatWibDateKey(now);
  const weekStartWib = addWibDays(wibToday, -6);
  const currentMonthStartWib = `${todayKey.slice(0, 4)}-${todayKey.slice(4, 6)}-01`;
  const normalizedCoupon = (couponCodeFilter ?? '').trim().toUpperCase();

  let effectivePeriod: SalesPeriod = period;
  let wibFrom = wibToday;
  let wibTo = wibToday;

  if (specificDate) {
    effectivePeriod = 'CUSTOM';
    wibFrom = specificDate;
    wibTo = specificDate;
  } else if (dateFrom || dateTo) {
    effectivePeriod = 'CUSTOM';
    wibFrom = dateFrom || dateTo || wibToday;
    wibTo = dateTo || dateFrom || wibToday;
  } else if (period === 'WEEKLY') {
    wibFrom = weekStartWib;
    wibTo = wibToday;
  } else if (period === 'MONTHLY') {
    wibFrom = currentMonthStartWib;
    wibTo = wibToday;
  }

  const filteredInvoices = db.invoices.filter((inv) => {
    const invDate = toWibIsoDate(inv.issued_at);
    if (invDate < wibFrom || invDate > wibTo) return false;

    if (paymentMethodFilter && paymentMethodFilter !== 'ALL') {
      if (inv.payment_method !== paymentMethodFilter) return false;
    }

    if (normalizedCoupon) {
      const parentOrder = db.orders.find((o) => o.id === inv.order_id);
      if ((parentOrder?.coupon_code_snapshot ?? '').toUpperCase() !== normalizedCoupon) {
        return false;
      }
    }
    return true;
  });

  let grossSubtotalIdr = 0;
  let totalDiscountIdr = 0;
  let netProductSalesIdr = 0;
  let totalServiceChargeIdr = 0;
  let totalTax11Idr = 0;
  let totalRoundingIdr = 0;
  let totalUniquePaymentCodeIdr = 0;
  let grossCollectedIdr = 0;
  let qrTotalIdr = 0;
  let cashTotalIdr = 0;
  const categoryMap = new Map<string, number>();

  for (const inv of filteredInvoices) {
    grossSubtotalIdr += inv.subtotal_idr;
    totalDiscountIdr += inv.discount_idr;
    netProductSalesIdr += inv.net_product_sales_idr;
    totalServiceChargeIdr += inv.service_charge_idr;
    totalTax11Idr += inv.tax_11_idr;
    totalRoundingIdr += inv.rounding_nominal_idr;
    totalUniquePaymentCodeIdr += inv.unique_payment_code_idr ?? 0;
    grossCollectedIdr += inv.final_total_idr;
    if (inv.payment_method === 'QR') {
      qrTotalIdr += inv.final_total_idr;
    } else {
      cashTotalIdr += inv.final_total_idr;
    }

    for (const item of inv.items_snapshot_json) {
      const catName = item.category_name_snapshot || 'Other';
      categoryMap.set(catName, (categoryMap.get(catName) ?? 0) + item.line_subtotal_idr);
    }
  }

  const netShopRevenueIdr = netProductSalesIdr + totalServiceChargeIdr + totalRoundingIdr;

  const revenueByCategory: RevenueByCategoryItem[] = [
    ...Array.from(categoryMap.entries()).map(([category_name, amount_idr]) => ({
      category_name,
      amount_idr,
    })),
    { category_name: 'Service Charge', amount_idr: totalServiceChargeIdr },
    { category_name: 'Rounding Nominal', amount_idr: totalRoundingIdr },
  ];

  return {
    period: effectivePeriod,
    date_from_wib: wibFrom,
    date_to_wib: wibTo,
    invoice_count: filteredInvoices.length,
    gross_subtotal_idr: grossSubtotalIdr,
    total_discount_idr: totalDiscountIdr,
    net_product_sales_idr: netProductSalesIdr,
    total_service_charge_idr: totalServiceChargeIdr,
    total_rounding_nominal_idr: totalRoundingIdr,
    net_shop_revenue_idr: netShopRevenueIdr,
    total_tax_11_idr: totalTax11Idr,
    total_unique_payment_code_idr: totalUniquePaymentCodeIdr,
    gross_collected_idr: grossCollectedIdr,
    total_revenue_idr: netShopRevenueIdr,
    payment_split: {
      qr_total_idr: qrTotalIdr,
      cash_total_idr: cashTotalIdr,
    },
    revenue_by_category: revenueByCategory,
    invoices: filteredInvoices,
  };
}

export function createMockCoupon(payload: CreateCouponRequest): CouponDto {
  const coupon: CouponDto = {
    id: crypto.randomUUID(),
    code: payload.code.trim().toUpperCase(),
    discount_type: payload.discount_type,
    discount_value: payload.discount_value,
    min_subtotal_idr: payload.min_subtotal_idr ?? 0,
    max_discount_idr: payload.max_discount_idr ?? null,
    max_uses: payload.max_uses ?? null,
    used_count: 0,
    starts_at: payload.starts_at,
    expires_at: payload.expires_at,
    is_active: payload.is_active ?? true,
    terms_description: payload.terms_description?.trim() || null,
    conditions_json: payload.conditions_json ?? [],
  };
  db.coupons.unshift(coupon);
  return coupon;
}

export function createMockStaffUser(
  payload: CreateStaffRequest,
):
  | { ok: true; staff: StaffUserDto }
  | { ok: false; status: number; code: string; message: string } {
  const strength = validatePasswordStrength(payload.password);
  if (!strength.valid) {
    return {
      ok: false,
      status: 400,
      code: 'WEAK_PASSWORD',
      message: 'Password must be >= 10 chars with uppercase, lowercase, digit, and symbol.',
    };
  }
  if (payload.password !== payload.retype_password) {
    return {
      ok: false,
      status: 400,
      code: 'PASSWORD_MISMATCH',
      message: 'Password and Retype Password must match.',
    };
  }
  const usernameLower = payload.username.trim().toLowerCase();
  const emailLower = payload.email.trim().toLowerCase();
  if (db.staffUsers.some((u) => u.username.toLowerCase() === usernameLower)) {
    return { ok: false, status: 409, code: 'USERNAME_TAKEN', message: 'Username already exists.' };
  }
  if (db.staffUsers.some((u) => u.email.toLowerCase() === emailLower)) {
    return { ok: false, status: 409, code: 'EMAIL_TAKEN', message: 'Email already exists.' };
  }

  const nowIso = new Date().toISOString();
  const staff: StaffUserDto = {
    id: crypto.randomUUID(),
    username: payload.username.trim(),
    email: emailLower,
    phone_number: payload.phone_number.trim(),
    full_name: payload.full_name.trim(),
    role: payload.role,
    status: 'PENDING_EMAIL_VERIFICATION',
    email_verified_at: null,
    created_at: nowIso,
    totp_enabled: false,
    totp_enrolled_at: null,
  };

  db.staffUsers.unshift(staff);
  db.staffPasswords[staff.id] = payload.password;
  db.staffOtps[staff.id] = {
    code: MOCK_DEFAULT_OTP,
    expiresAtMs: Date.now() + 10 * 60_000,
    attempts: 0,
    lastSentAtMs: Date.now(),
  };

  return { ok: true, staff };
}
