import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateCashChangeDenominations,
  calculateCouponDiscountIdr,
  calculateDibuletinAdjustmentIdr,
  calculateOrderTotals,
  DEFAULT_SERVICE_CHARGE_IDR,
  evaluateCouponConditions,
  evaluateCouponEligibility,
  formatIdr,
  formatUniqueCodePadded,
  formatWibCalendarDate,
  formatWibDateDisplay,
  formatWibDateKey,
  formatWibDateTime,
  formatWibTime,
  RUPIAH_DENOMINATIONS,
} from '../../../shared/contracts/pricing.ts';
import {
  buildPerTableQrUrl,
  COUPON_CODE_REGEX,
  INVOICE_NUMBER_REGEX,
  OTP_CODE_REGEX,
  PHONE_ID_REGEX,
  SGC_CODE_REGEX,
  TABLE_CODE_REGEX,
  USERNAME_REGEX,
  validateAndNormalizeQrTargetUrl,
  getPasswordStrengthSignal,
  validatePasswordStrength,
} from '../../../shared/contracts/validation.ts';
import {
  formatProductAuditHuman,
  matchesStaffAuditAction,
  textIncludes,
} from '../../../shared/contracts/auditHistory.ts';
import { paginate } from '../../../frontend/src/shared/pagination.ts';
import {
  applyOrdersFilterParams,
  countActiveOrdersFilters,
  createDefaultOrdersFilter,
  validateOrdersFilter,
} from '../../../frontend/src/surfaces/admin/ordersFilterState.ts';
import {
  countActiveProductsFilters,
  createDefaultProductsFilter,
} from '../../../frontend/src/surfaces/admin/productsFilterState.ts';
import {
  countActiveAuditFilters,
  createDefaultAuditFilter,
  validateAuditFilter,
} from '../../../frontend/src/surfaces/admin/auditFilterState.ts';
import { resolveErrorGuidance } from '../../../frontend/src/shared/errorGuidance.ts';
import {
  createOrderRequestSchema,
  createStaffRequestSchema,
  dashboardResponseSchema,
  salesSummaryResponseSchema,
  verifyPaymentRequestSchema,
} from '../../../shared/contracts/schemas.ts';

test('calculateCouponDiscountIdr handles PERCENT, max cap, min subtotal, FIXED, and null coupon', () => {
  assert.equal(calculateCouponDiscountIdr(100_000, null), 0);

  const stars20 = {
    discount_type: 'PERCENT' as const,
    discount_value: 20,
    min_subtotal_idr: 50_000,
    max_discount_idr: null,
  };
  assert.equal(calculateCouponDiscountIdr(100_000, stars20), 20_000);
  // Below minimum spend returns 0
  assert.equal(calculateCouponDiscountIdr(49_999, stars20), 0);

  // Max discount cap respected
  const capped = {
    discount_type: 'PERCENT' as const,
    discount_value: 50,
    min_subtotal_idr: 0,
    max_discount_idr: 25_000,
  };
  assert.equal(calculateCouponDiscountIdr(100_000, capped), 25_000);

  // FIXED discount clamped to subtotal
  const fixed = {
    discount_type: 'FIXED' as const,
    discount_value: 30_000,
    min_subtotal_idr: 10_000,
    max_discount_idr: null,
  };
  assert.equal(calculateCouponDiscountIdr(50_000, fixed), 30_000);
  assert.equal(calculateCouponDiscountIdr(20_000, fixed), 20_000);

  assert.throws(() => calculateCouponDiscountIdr(50_000.5, stars20), RangeError);
  assert.throws(() => calculateCouponDiscountIdr(-100, stars20), RangeError);
});

test('post-discount 11% tax and Dibuletin round-UP math match PRD FR-04 and FR-10', () => {
  const disc = calculateCouponDiscountIdr(100_000, {
    discount_type: 'PERCENT',
    discount_value: 20,
    min_subtotal_idr: 50_000,
    max_discount_idr: null,
  });
  assert.equal(disc, 20_000);

  // QR forces rounding_adjustment_idr = 0 even when applyCashRounding is true
  const qrTotals = calculateOrderTotals(100_000, disc, 'QR', true);
  assert.deepEqual(qrTotals, {
    subtotal_idr: 100_000,
    discount_idr: 20_000,
    service_charge_idr: 0,
    taxable_idr: 80_000,
    tax_idr: 8_800,
    pre_rounding_total_idr: 88_800,
    rounding_adjustment_idr: 0,
    unique_payment_code_idr: 0,
    total_payable_idr: 88_800,
    final_total_idr: 88_800,
  });

  // Rule B1: Rp 2.000 service charge added to discounted subtotal before 11% PB1 tax
  const withServiceCharge = calculateOrderTotals(100_000, disc, 'QR', false, DEFAULT_SERVICE_CHARGE_IDR);
  assert.deepEqual(withServiceCharge, {
    subtotal_idr: 100_000,
    discount_idr: 20_000,
    service_charge_idr: 2_000,
    taxable_idr: 82_000,
    tax_idr: 9_020,
    pre_rounding_total_idr: 91_020,
    rounding_adjustment_idr: 0,
    unique_payment_code_idr: 0,
    total_payable_idr: 91_020,
    final_total_idr: 91_020,
  });

  // Rule B1 + Dibuletin: 62.000 + 2.000 = 64.000 -> 11% tax 7.040 -> 71.040 -> +460 -> 71.500
  const serviceCashRounded = calculateOrderTotals(62_000, 0, 'CASH', true, 2_000);
  assert.equal(serviceCashRounded.taxable_idr, 64_000);
  assert.equal(serviceCashRounded.tax_idr, 7_040);
  assert.equal(serviceCashRounded.rounding_adjustment_idr, 460);
  assert.equal(serviceCashRounded.final_total_idr, 71_500);

  // PRD FR-10: 68534 -> 69000 (+466) when Cash + Dibuletin Yes
  const cashRounded = calculateOrderTotals(61_742, 0, 'CASH', true);
  assert.equal(cashRounded.tax_idr, 6_792);
  assert.equal(cashRounded.pre_rounding_total_idr, 68_534);
  assert.equal(cashRounded.rounding_adjustment_idr, 466);
  assert.equal(cashRounded.final_total_idr, 69_000);

  // Dibuletin No keeps exact 68534
  const cashUnrounded = calculateOrderTotals(61_742, 0, 'CASH', false);
  assert.equal(cashUnrounded.rounding_adjustment_idr, 0);
  assert.equal(cashUnrounded.final_total_idr, 68_534);

  // Review Focus #4: exact Rp 500 multiple stays +0 when Dibuletin Yes
  const exactMultiple = calculateOrderTotals(50_000, 0, 'CASH', true);
  assert.equal(exactMultiple.pre_rounding_total_idr, 55_500);
  assert.equal(exactMultiple.rounding_adjustment_idr, 0);
  assert.equal(exactMultiple.final_total_idr, 55_500);

  assert.equal(calculateDibuletinAdjustmentIdr(68_534, 'QR', true), 0);
  assert.equal(calculateDibuletinAdjustmentIdr(68_534, 'CASH', true), 466);
  assert.equal(calculateDibuletinAdjustmentIdr(69_000, 'CASH', true), 0);
  assert.throws(() => calculateOrderTotals(10_000.25, 0, 'CASH', false), RangeError);
});

test('evaluateCouponConditions enforces AND combo min-qty rules by category and product', () => {
  const CAT_PASTRIES = '11111111-1111-4111-8111-111111111103';
  const CAT_COFFEE = '11111111-1111-4111-8111-111111111101';
  const PROD_CAPPUCCINO = '22222222-2222-4222-8222-222222222201';
  const PROD_CROISSANT = '22222222-2222-4222-8222-222222222205';

  const rules = [
    {
      target_type: 'CATEGORY' as const,
      target_id: CAT_PASTRIES,
      target_label: 'Pastries',
      min_qty: 1,
    },
    {
      target_type: 'PRODUCT' as const,
      target_id: PROD_CAPPUCCINO,
      target_label: 'Cappuccino Latte',
      min_qty: 1,
    },
  ];

  // Empty conditions are always eligible
  assert.deepEqual(evaluateCouponConditions([], []), { eligible: true, unmet_conditions: [] });

  // Missing Pastry category
  const missingPastry = evaluateCouponConditions(rules, [
    { product_id: PROD_CAPPUCCINO, category_id: CAT_COFFEE, quantity: 2 },
  ]);
  assert.equal(missingPastry.eligible, false);
  assert.equal(missingPastry.unmet_conditions.length, 1);
  assert.equal(missingPastry.unmet_conditions[0]?.target_label, 'Pastries');
  assert.equal(missingPastry.unmet_conditions[0]?.missing_qty, 1);

  // Qualifying combo
  const qualified = evaluateCouponConditions(rules, [
    { product_id: PROD_CAPPUCCINO, category_id: CAT_COFFEE, quantity: 1 },
    { product_id: PROD_CROISSANT, category_id: CAT_PASTRIES, quantity: 1 },
  ]);
  assert.deepEqual(qualified, { eligible: true, unmet_conditions: [] });
});

test('pricing module exports formatIdr and Rupiah denomination recommender', () => {
  assert.equal(formatIdr(69_000), 'Rp 69.000');
  assert.equal(RUPIAH_DENOMINATIONS.length, 10);
  assert.deepEqual(calculateCashChangeDenominations(100_000, 68_534), {
    change_idr: 31_466,
    denominations: [
      { denomination: 20_000, count: 1 },
      { denomination: 10_000, count: 1 },
      { denomination: 1_000, count: 1 },
      { denomination: 200, count: 2 },
    ],
    unbreakable_remainder_idr: 66,
  });
});

test('WIB midnight boundary produces WIB calendar date (Review Focus #1)', () => {
  // 2026-12-06T17:30:00Z === 2026-12-07T00:30:00+07:00
  assert.equal(formatWibDateKey(new Date('2026-12-06T17:30:00Z')), '20261207');
  // 2026-12-06T16:59:59Z === 2026-12-06T23:59:59+07:00
  assert.equal(formatWibDateKey(new Date('2026-12-06T16:59:59Z')), '20261206');

  const formatted = formatWibDateTime('2026-12-06T17:30:00Z');
  assert.match(formatted, /07 Dec 2026/);
  assert.match(formatted, /00:30 WIB/);

  const display = formatWibDateDisplay(new Date('2026-12-06T17:30:00Z'));
  assert.match(display, /07 Dec 2026/);
});

test('password complexity and identifier regexes match PRD FR-06 and FR-07', () => {
  assert.equal(validatePasswordStrength('password123').valid, false);
  assert.equal(validatePasswordStrength('StarsGlu2026').valid, false);
  assert.equal(validatePasswordStrength('starsglu#2026').valid, false);
  assert.equal(validatePasswordStrength('Stars#2').valid, false);
  assert.equal(validatePasswordStrength('Stars#202').valid, false);
  assert.equal(validatePasswordStrength('Stars#2026').valid, true);
  assert.equal(validatePasswordStrength('StarsGlu#2026').valid, true);

  assert.equal(getPasswordStrengthSignal('').level, 'low');
  assert.equal(getPasswordStrengthSignal('abc').label, 'Low');
  assert.equal(getPasswordStrengthSignal('Abcdef12').label, 'Medium');
  assert.equal(getPasswordStrengthSignal('Stars#2026').label, 'Strong');

  assert.equal(SGC_CODE_REGEX.test('SGC-8K4M9P'), true);
  assert.equal(SGC_CODE_REGEX.test('SGC-8K4M9P2X'), true);
  assert.equal(SGC_CODE_REGEX.test('SGC-0O1I9P2X'), false);
  assert.equal(SGC_CODE_REGEX.test('SGC-0O1I9P'), false);
  assert.equal(SGC_CODE_REGEX.test('SLIP-8K4M'), false);
  assert.equal(INVOICE_NUMBER_REGEX.test('INV-20261207-9X4K2P'), true);
  assert.equal(TABLE_CODE_REGEX.test('T04'), true);
  assert.equal(TABLE_CODE_REGEX.test('COUNTER'), true);
  assert.equal(TABLE_CODE_REGEX.test('TAKE_AWAY'), true);
  assert.equal(COUPON_CODE_REGEX.test('STARS20'), true);
  assert.equal(PHONE_ID_REGEX.test('+6281234567890'), true);
  assert.equal(PHONE_ID_REGEX.test('081234567890'), true);
  assert.equal(USERNAME_REGEX.test('rina_pos'), true);
  assert.equal(OTP_CODE_REGEX.test('482916'), true);
});

test('Zod schemas enforce integer IDR, availability guard, password match, and Rounding Nominal', () => {
  const validOrder = createOrderRequestSchema.safeParse({
    table_code: 'T04',
    customer_name: 'Budi',
    payment_method: 'CASH',
    coupon_code: 'STARS20',
    items: [
      {
        product_id: '550e8400-e29b-41d4-a716-446655440000',
        option_ids: ['550e8400-e29b-41d4-a716-446655440001'],
        quantity: 2,
        optional_request: 'Extra hot foam',
      },
    ],
  });
  assert.equal(validOrder.success, true);

  const emptyOrder = createOrderRequestSchema.safeParse({
    table_code: 'T04',
    customer_name: 'Budi',
    payment_method: 'QR',
    items: [],
  });
  assert.equal(emptyOrder.success, false);

  const missingAvail = verifyPaymentRequestSchema.safeParse({
    availability_confirmed: false,
    confirmed_payment_method: 'QR',
    apply_cash_rounding: false,
    cash_received_idr: null,
  });
  assert.equal(missingAvail.success, false);

  const qrWithRounding = verifyPaymentRequestSchema.safeParse({
    availability_confirmed: true,
    confirmed_payment_method: 'QR',
    apply_cash_rounding: true,
    cash_received_idr: null,
  });
  assert.equal(qrWithRounding.success, false);

  const cashWithoutReceived = verifyPaymentRequestSchema.safeParse({
    availability_confirmed: true,
    confirmed_payment_method: 'CASH',
    apply_cash_rounding: true,
    cash_received_idr: null,
  });
  assert.equal(cashWithoutReceived.success, false);

  const validCashVerify = verifyPaymentRequestSchema.safeParse({
    availability_confirmed: true,
    confirmed_payment_method: 'CASH',
    apply_cash_rounding: true,
    cash_received_idr: 100_000,
  });
  assert.equal(validCashVerify.success, true);

  const mismatchedStaff = createStaffRequestSchema.safeParse({
    email: 'rina@starsglu.id',
    phone_number: '+6281234567890',
    username: 'rina_pos',
    full_name: 'Rina',
    role: 'CASHIER',
    password: 'StarsGlu#2026',
    retype_password: 'StarsGlu#2027',
  });
  assert.equal(mismatchedStaff.success, false);

  const validSales = salesSummaryResponseSchema.safeParse({
    period: 'TODAY',
    date_from_wib: '2026-12-07',
    date_to_wib: '2026-12-07',
    invoice_count: 2,
    gross_subtotal_idr: 91_742,
    total_discount_idr: 0,
    net_product_sales_idr: 91_742,
    total_service_charge_idr: 4_000,
    total_rounding_nominal_idr: 466,
    net_shop_revenue_idr: 96_208,
    total_tax_11_idr: 10_532,
    gross_collected_idr: 106_740,
    total_revenue_idr: 96_208,
    payment_split: { qr_total_idr: 35_520, cash_total_idr: 71_220 },
    revenue_by_category: [
      { category_name: 'Coffee', amount_idr: 68_000 },
      { category_name: 'Pastries', amount_idr: 23_742 },
      { category_name: 'Service Charge', amount_idr: 4_000 },
      { category_name: 'Rounding Nominal', amount_idr: 466 },
    ],
    invoices: [],
  });
  assert.equal(validSales.success, true);

  const validDashboard = dashboardResponseSchema.safeParse({
    range: '30d',
    total_revenue_idr: 112_500,
    net_shop_revenue_idr: 112_500,
    total_service_charge_idr: 4_000,
    total_tax_11_idr: 12_210,
    total_rounding_nominal_idr: 1_500,
    gross_collected_idr: 124_710,
    service_charge_idr: 2_000,
    total_products: 24,
    all_time_completed_orders: 1248,
    revenue_series: [{ date_wib: '2026-12-07', total_revenue_idr: 112_500, rounding_nominal_idr: 1_500 }],
    revenue_by_category: [
      { category_name: 'Service Charge', amount_idr: 4_000 },
      { category_name: 'Rounding Nominal', amount_idr: 1_500 },
    ],
    top_products: [],
    recent_orders: [],
  });
  assert.equal(validDashboard.success, true);
});

test('formatWibTime & formatWibDateTime support HH:MM and seconds-precision HH:MM:SS WIB (Items #12 & 2.5H #10)', () => {
  assert.equal(formatWibTime('2026-12-06T17:30:00Z'), '00:30');
  assert.equal(formatWibTime('2026-12-07T07:05:00Z'), '14:05');
  assert.equal(formatWibTime('2026-12-06T17:30:45Z', true), '00:30:45');
  assert.equal(formatWibDateTime('2026-12-06T17:30:45Z', true), '07 Dec 2026, 00:30:45 WIB');

  const nowMs = Date.parse('2026-12-07T10:00:00Z');
  const baseCoupon = {
    min_subtotal_idr: 50_000,
    max_uses: 10,
    used_count: 2,
    starts_at: '2026-01-01T00:00:00Z',
    expires_at: '2027-12-31T23:59:59Z',
    is_active: true,
    conditions_json: [],
  };

  const ok = evaluateCouponEligibility(baseCoupon, 60_000, [], nowMs);
  assert.equal(ok.eligible, true);
  assert.equal(ok.reason_badge, null);

  const minSpendFail = evaluateCouponEligibility(baseCoupon, 30_000, [], nowMs);
  assert.equal(minSpendFail.eligible, false);
  assert.equal(minSpendFail.reason_code, 'MIN_SUBTOTAL');
  assert.equal(minSpendFail.reason_badge, 'Min. spend not met');
  assert.equal(minSpendFail.shortfall_idr, 20_000);

  const quotaFail = evaluateCouponEligibility(
    { ...baseCoupon, used_count: 10 },
    80_000,
    [],
    nowMs,
  );
  assert.equal(quotaFail.eligible, false);
  assert.equal(quotaFail.reason_code, 'QUOTA_EXHAUSTED');
  assert.equal(quotaFail.reason_badge, 'Quota exhausted');

  const comboFail = evaluateCouponEligibility(
    {
      ...baseCoupon,
      min_subtotal_idr: 0,
      conditions_json: [
        {
          target_type: 'CATEGORY',
          target_id: '11111111-1111-4111-8111-111111111103',
          target_label: 'Pastries',
          min_qty: 1,
        },
      ],
    },
    32_000,
    [{ product_id: '22222222-2222-4222-8222-222222222201', category_id: '11111111-1111-4111-8111-111111111101', quantity: 1 }],
    nowMs,
  );
  assert.equal(comboFail.eligible, false);
  assert.equal(comboFail.reason_code, 'CONDITIONS_NOT_MET');
  assert.equal(comboFail.reason_badge, 'Combo requirements not met');
});

test('validateAndNormalizeQrTargetUrl & buildPerTableQrUrl normalize URLs without trailing ? or duplicate query params (Batch 2.5J #12)', () => {
  assert.equal(validateAndNormalizeQrTargetUrl('').ok, false);
  assert.equal(validateAndNormalizeQrTargetUrl('ftp://cafe.starsglu.com/menu').ok, false);
  assert.equal(validateAndNormalizeQrTargetUrl('not-a-url').ok, false);

  const normalized = validateAndNormalizeQrTargetUrl(
    '  https://cafe.starsglu.com/menu/?table=OLD&foo=bar#top  ',
  );
  assert.deepEqual(normalized, {
    ok: true,
    url: 'https://cafe.starsglu.com/menu',
  });

  assert.equal(
    buildPerTableQrUrl('https://cafe.starsglu.com/menu/?stale=1', 'T04'),
    'https://cafe.starsglu.com/menu?table=T04',
  );
});

test('formatProductAuditHuman produces human-readable diffs without raw JSON (Batch 2.5K #1)', () => {
  const created = formatProductAuditHuman({
    action: 'PRODUCT_CREATED',
    before_snapshot_json: null,
    after_snapshot_json: {
      name: 'Cappuccino Latte',
      price_idr: 32_000,
      category_name: 'Coffee',
      is_available: true,
      option_groups: [{ name: 'Temperature' }],
    },
  });
  assert.equal(created.actionLabel, 'Product Created');
  assert.equal(created.summary, 'Created product "Cappuccino Latte".');
  assert.deepEqual(created.details, [
    'Price: Rp 32.000',
    'Category: Coffee',
    'Availability: Available',
    'Option Groups: 1',
  ]);

  const updated = formatProductAuditHuman({
    action: 'PRODUCT_UPDATED',
    before_snapshot_json: {
      name: 'Cappuccino Latte',
      price_idr: 32_000,
      category_name: 'Coffee',
      is_available: true,
      option_groups: [{ name: 'Temperature' }],
    },
    after_snapshot_json: {
      name: 'Cappuccino Latte',
      price_idr: 35_000,
      category_name: 'Signature',
      is_available: true,
      option_groups: [{ name: 'Temperature' }, { name: 'Size' }],
    },
  });
  assert.equal(updated.actionLabel, 'Product Updated');
  assert.deepEqual(updated.details, [
    'Price: Rp 32.000 -> Rp 35.000',
    'Category: Coffee -> Signature',
    'Option Groups updated',
  ]);

  const toggledOut = formatProductAuditHuman({
    action: 'PRODUCT_AVAILABILITY_TOGGLED',
    before_snapshot_json: { name: 'Cappuccino Latte', is_available: true },
    after_snapshot_json: { name: 'Cappuccino Latte', is_available: false },
  });
  assert.equal(toggledOut.actionLabel, 'Stock Status Changed -> Out of Stock');
  assert.equal(toggledOut.summary, 'Marked "Cappuccino Latte" as Out of Stock.');
  assert.deepEqual(toggledOut.details, ['Availability: Available -> Out of Stock']);

  const archived = formatProductAuditHuman({
    action: 'PRODUCT_ARCHIVED',
    before_snapshot_json: { name: 'Cappuccino Latte', is_available: true, archived_at: null },
    after_snapshot_json: { name: 'Cappuccino Latte', is_available: false, archived_at: '2026-12-09T00:00:00Z' },
  });
  assert.equal(archived.actionLabel, 'Archived');
  assert.match(archived.summary, /Archived product "Cappuccino Latte"/);
});

test('matchesStaffAuditAction, paginate, and ordersFilterState helpers work across edge cases (Batch 2.5K #3, #5-#7, #9)', () => {
  assert.equal(
    matchesStaffAuditAction('ACTIVATED', {
      action: 'STAFF_STATUS_CHANGED',
      summary: 'Updated cashier status from DEACTIVATED to ACTIVE.',
    }),
    true,
  );
  assert.equal(
    matchesStaffAuditAction('DEACTIVATED', {
      action: 'STAFF_STATUS_CHANGED',
      summary: 'Updated cashier status from DEACTIVATED to ACTIVE.',
    }),
    false,
  );
  assert.equal(textIncludes('Sari Wulandari', 'wulan'), true);
  assert.equal(textIncludes('Sari Wulandari', 'raka'), false);

  const emptySlice = paginate([], 2, 8);
  assert.deepEqual(emptySlice, { items: [], page: 1, totalPages: 1, total: 0, from: 0, to: 0 });

  const page2 = paginate([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 2, 8);
  assert.deepEqual(page2, { items: [9, 10], page: 2, totalPages: 2, total: 10, from: 9, to: 10 });

  const clamped = paginate([1, 2, 3], 99, 8);
  assert.equal(clamped.page, 1);

  const def = createDefaultOrdersFilter();
  assert.equal(def.paymentMethod, '');
  assert.equal(countActiveOrdersFilters(def), 0);
  assert.equal(validateOrdersFilter(def), null);
  assert.equal(countActiveOrdersFilters({ ...def, paymentMethod: 'QR' }), 1);
  assert.equal(
    countActiveOrdersFilters({
      ...def,
      status: 'COMPLETED',
      paymentMethod: 'CASH',
      dateMode: 'SPECIFIC_DATE',
    }),
    3,
  );
  assert.equal(
    validateOrdersFilter({ ...def, dateMode: 'DATE_RANGE', dateFrom: '2026-12-10', dateTo: '2026-12-01' }),
    'From Date must be on or before To Date.',
  );

  const paramsWithMethod = new URLSearchParams();
  applyOrdersFilterParams(paramsWithMethod, { ...def, status: 'COMPLETED', paymentMethod: 'QR' });
  assert.equal(paramsWithMethod.get('order_status'), 'COMPLETED');
  assert.equal(paramsWithMethod.get('payment_method'), 'QR');

  const paramsDefault = new URLSearchParams();
  applyOrdersFilterParams(paramsDefault, def);
  assert.equal(paramsDefault.has('payment_method'), false);

  const prodDef = createDefaultProductsFilter();
  assert.deepEqual(prodDef, { categoryId: 'ALL', stock: 'ALL' });
  assert.equal(countActiveProductsFilters(prodDef), 0);
  assert.equal(countActiveProductsFilters({ categoryId: 'cat-coffee', stock: 'ALL' }), 1);
  assert.equal(countActiveProductsFilters({ categoryId: 'cat-coffee', stock: 'SOLD_OUT' }), 2);
});

test('QRIS unique payment code (001-199) adds only to total_payable_idr without altering subtotal, service charge, or 11% PB1 tax (Batch 2.5L #2)', () => {
  const qrisTotals = calculateOrderTotals(100_000, 20_000, 'QR', false, 2_000, 137);
  assert.deepEqual(qrisTotals, {
    subtotal_idr: 100_000,
    discount_idr: 20_000,
    service_charge_idr: 2_000,
    taxable_idr: 82_000,
    tax_idr: 9_020,
    pre_rounding_total_idr: 91_020,
    rounding_adjustment_idr: 0,
    unique_payment_code_idr: 137,
    total_payable_idr: 91_157,
    final_total_idr: 91_157,
  });

  // CASH ignores any non-zero unique payment code
  const cashTotals = calculateOrderTotals(100_000, 20_000, 'CASH', false, 2_000, 137);
  assert.equal(cashTotals.unique_payment_code_idr, 0);
  assert.equal(cashTotals.total_payable_idr, 91_020);
  assert.equal(cashTotals.final_total_idr, 91_020);

  assert.equal(formatUniqueCodePadded(7), '007');
  assert.equal(formatUniqueCodePadded(137), '137');
  assert.throws(() => calculateOrderTotals(50_000, 0, 'QR', false, 2_000, 200), RangeError);
});

test('formatWibCalendarDate formats ISO YYYY-MM-DD dates as DD MMM YYYY in WIB (Batch 2.5N #6)', () => {
  assert.equal(formatWibCalendarDate('2026-12-10'), '10 Dec 2026');
  assert.equal(formatWibCalendarDate('2026-01-05'), '05 Jan 2026');
  assert.throws(() => formatWibCalendarDate('10-12-2026'), RangeError);
});

test('audit filter helpers count non-default facets and validate WIB date bounds (Batch 2.5O #3)', () => {
  const def = createDefaultAuditFilter();
  assert.equal(countActiveAuditFilters(def), 0);
  assert.equal(validateAuditFilter(def), null);

  assert.equal(
    countActiveAuditFilters({
      ...def,
      actor: 'developer',
      fullName: 'Raka',
      select: 'XLSX',
      dateMode: 'DATE_RANGE',
    }),
    4,
  );
  assert.equal(
    validateAuditFilter({
      ...def,
      dateMode: 'DATE_RANGE',
      dateFrom: '2026-12-12',
      dateTo: '2026-12-10',
    }),
    'From Date must be on or before To Date.',
  );
});

test('resolveErrorGuidance produces headline, explanation, and recovery steps across error classes (Batch 2.5O #12)', () => {
  const network = resolveErrorGuidance({ error: new TypeError('Failed to fetch') });
  assert.equal(network.headline, 'Connection interrupted');
  assert.ok(!network.explanation.includes('Failed to fetch'));
  assert.ok(network.steps.length >= 2);

  const totp = resolveErrorGuidance({
    code: 'INVALID_TOTP_CODE',
    message: 'Incorrect 6-digit Google Authenticator code.',
  });
  assert.equal(totp.headline, 'Authenticator code not accepted');
  assert.match(totp.explanation, /Incorrect 6-digit Google Authenticator code/);
  assert.ok(totp.steps.some((s) => /Google Authenticator|backup/i.test(s)));

  const coupon = resolveErrorGuidance({
    message: 'Coupon STARS20 detached: minimum subtotal Rp 50.000 not met.',
  });
  assert.equal(coupon.headline, 'Coupon detached after order update');
  assert.equal(coupon.tone, 'warning');
  assert.ok(coupon.steps.length >= 2);

  const lookup = resolveErrorGuidance({ code: 'ORDER_NOT_FOUND', message: 'Order ID not found' });
  assert.equal(lookup.headline, 'Order ID not found');
  assert.ok(lookup.steps.some((s) => /SGC-/i.test(s)));
});
