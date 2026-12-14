import { z } from 'zod';
import {
  COUPON_CODE_REGEX,
  INVOICE_NUMBER_REGEX,
  OTP_CODE_REGEX,
  PHONE_ID_REGEX,
  SGC_CODE_REGEX,
  TABLE_CODE_REGEX,
  USERNAME_REGEX,
  validatePasswordStrength,
} from './validation.js';

// === Core Primitives & Domain Enums ===
export const uuidSchema = z.string().uuid();
export const nonNegativeIntIdrSchema = z.number().int().min(0);
export const positiveIntIdrSchema = z.number().int().positive();
export const uniquePaymentCodeIdrSchema = z.number().int().min(0).max(199);

export const staffRoleSchema = z.enum(['DEVELOPER', 'ADMIN', 'CASHIER']);
export type StaffRole = z.infer<typeof staffRoleSchema>;

export const staffStatusSchema = z.enum([
  'PENDING_EMAIL_VERIFICATION',
  'ACTIVE',
  'DEACTIVATED',
]);
export type StaffStatus = z.infer<typeof staffStatusSchema>;

export const orderStatusSchema = z.enum([
  'WAITING_PAYMENT',
  'PAID',
  'IN_PROGRESS',
  'READY',
  'COMPLETED',
  'CANCELLED',
]);
export type OrderStatus = z.infer<typeof orderStatusSchema>;

export const paymentStatusSchema = z.enum(['UNPAID', 'PAID']);
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;

export const paymentMethodSchema = z.enum(['QR', 'CASH']);
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;

export const orderSourceSchema = z.enum(['CUSTOMER_QR', 'CASHIER_WALK_IN']);
export type OrderSource = z.infer<typeof orderSourceSchema>;

export const optionSelectionTypeSchema = z.enum(['SINGLE', 'MULTIPLE']);
export type OptionSelectionType = z.infer<typeof optionSelectionTypeSchema>;

export const couponDiscountTypeSchema = z.enum(['PERCENT', 'FIXED']);
export type CouponDiscountType = z.infer<typeof couponDiscountTypeSchema>;

export const salesPeriodSchema = z.enum(['TODAY', 'WEEKLY', 'MONTHLY', 'CUSTOM']);
export type SalesPeriod = z.infer<typeof salesPeriodSchema>;

export const salesExportFormatSchema = z.enum(['PDF', 'XLSX']);
export type SalesExportFormat = z.infer<typeof salesExportFormatSchema>;

export const dashboardRangeSchema = z.enum(['today', '7d', '30d', '12m', 'custom']);
export type DashboardRange = z.infer<typeof dashboardRangeSchema>;

export const actorTypeSchema = z.enum(['GUEST', 'STAFF', 'SYSTEM']);
export type ActorType = z.infer<typeof actorTypeSchema>;

export const API_ERROR_CODES = {
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
} as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES];

// === System & Error Contracts ===
export const apiErrorResponseSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
  timestamp: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const readyResponseSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({
    postgres: z.boolean(),
    redis: z.boolean(),
    minio: z.boolean(),
  }),
});
export type ReadyResponse = z.infer<typeof readyResponseSchema>;

// === Catalog, Tables & Menu ===
export const categoryDtoSchema = z.object({
  id: uuidSchema,
  name: z.string().min(1).max(80),
  slug: z.string().min(1).max(80),
  display_order: z.number().int().min(0),
  is_active: z.boolean(),
});
export type CategoryDto = z.infer<typeof categoryDtoSchema>;

export const optionDtoSchema = z.object({
  id: uuidSchema,
  group_id: uuidSchema,
  name: z.string().min(1).max(80),
  price_delta_idr: nonNegativeIntIdrSchema,
  is_available: z.boolean(),
  display_order: z.number().int().min(0),
});
export type OptionDto = z.infer<typeof optionDtoSchema>;

export const optionGroupDtoSchema = z.object({
  id: uuidSchema,
  product_id: uuidSchema,
  name: z.string().min(1).max(80),
  selection_type: optionSelectionTypeSchema,
  is_required: z.boolean(),
  display_order: z.number().int().min(0),
  options: z.array(optionDtoSchema),
});
export type OptionGroupDto = z.infer<typeof optionGroupDtoSchema>;

export const productDtoSchema = z.object({
  id: uuidSchema,
  category_id: uuidSchema,
  category_name: z.string().min(1).max(80).optional(),
  name: z.string().min(1).max(120),
  description: z.string().max(500),
  price_idr: z.number().int().min(1000),
  image_key: z.string().nullable(),
  image_url: z.string().nullable(),
  is_available: z.boolean(),
  archived_at: z.string().nullable(),
  option_groups: z.array(optionGroupDtoSchema),
});
export type ProductDto = z.infer<typeof productDtoSchema>;

export const tableDtoSchema = z.object({
  id: uuidSchema,
  table_code: z.string().regex(TABLE_CODE_REGEX),
  label: z.string().trim().max(60).nullable().optional(),
  is_active: z.boolean(),
  qr_target: z.string().optional(),
});
export type TableDto = z.infer<typeof tableDtoSchema>;

export const adminTablesResponseSchema = z.object({
  tables: z.array(tableDtoSchema),
  universal_qr_url: z.string().optional(),
  universal_qr_target: z.string(),
  qr_base_url: z.string().nullable().optional(),
});
export type AdminTablesResponse = z.infer<typeof adminTablesResponseSchema>;

export const updateUniversalQrTargetRequestSchema = z.object({
  qr_base_url: z.string().trim().max(500).nullable(),
});
export type UpdateUniversalQrTargetRequest = z.infer<typeof updateUniversalQrTargetRequestSchema>;

export const deleteTableResponseSchema = z.object({
  deleted: z.literal(true),
  id: uuidSchema,
  table_code: z.string().regex(TABLE_CODE_REGEX),
});
export type DeleteTableResponse = z.infer<typeof deleteTableResponseSchema>;

export const menuResponseSchema = z.object({
  categories: z.array(categoryDtoSchema),
  products: z.array(productDtoSchema),
  tables: z.array(tableDtoSchema),
  service_charge_idr: nonNegativeIntIdrSchema.default(2000),
});
export type MenuResponse = z.infer<typeof menuResponseSchema>;

// === Store Settings ===
export const storeSettingsDtoSchema = z.object({
  service_charge_idr: nonNegativeIntIdrSchema,
  qr_base_url: z.string().nullable().default(null),
  updated_by: uuidSchema.nullable(),
  updated_at: z.string(),
});
export type StoreSettingsDto = z.infer<typeof storeSettingsDtoSchema>;

export const updateStoreSettingsRequestSchema = z
  .object({
    service_charge_idr: nonNegativeIntIdrSchema.optional(),
    qr_base_url: z.string().trim().max(500).nullable().optional(),
  })
  .refine(
    (val) => val.service_charge_idr !== undefined || val.qr_base_url !== undefined,
    { message: 'At least one store setting field is required.' },
  );
export type UpdateStoreSettingsRequest = z.infer<typeof updateStoreSettingsRequestSchema>;

// === Coupons ===
export const couponConditionTargetTypeSchema = z.enum(['CATEGORY', 'PRODUCT']);
export type CouponConditionTargetType = z.infer<typeof couponConditionTargetTypeSchema>;

export const couponConditionRuleSchema = z.object({
  target_type: couponConditionTargetTypeSchema,
  target_id: uuidSchema,
  target_label: z.string().trim().min(1).max(120),
  min_qty: z.number().int().min(1).max(100),
});
export type CouponConditionRule = z.infer<typeof couponConditionRuleSchema>;

export const couponDtoSchema = z.object({
  id: uuidSchema,
  code: z.string().regex(COUPON_CODE_REGEX),
  discount_type: couponDiscountTypeSchema,
  discount_value: positiveIntIdrSchema,
  min_subtotal_idr: nonNegativeIntIdrSchema,
  max_discount_idr: positiveIntIdrSchema.nullable(),
  max_uses: z.number().int().positive().nullable(),
  used_count: z.number().int().min(0),
  starts_at: z.string(),
  expires_at: z.string(),
  is_active: z.boolean(),
  terms_description: z.string().nullable().default(null),
  conditions_json: z.array(couponConditionRuleSchema).default([]),
});
export type CouponDto = z.infer<typeof couponDtoSchema>;

export const createCouponRequestSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(COUPON_CODE_REGEX),
    discount_type: couponDiscountTypeSchema,
    discount_value: positiveIntIdrSchema,
    min_subtotal_idr: nonNegativeIntIdrSchema.default(0),
    max_discount_idr: positiveIntIdrSchema.nullable().default(null),
    max_uses: z.number().int().positive().nullable().default(null),
    starts_at: z.string().min(1),
    expires_at: z.string().min(1),
    is_active: z.boolean().default(true),
    terms_description: z.string().trim().max(300).nullable().optional().default(null),
    conditions_json: z.array(couponConditionRuleSchema).max(10).optional().default([]),
  })
  .superRefine((val, ctx) => {
    if (val.discount_type === 'PERCENT' && val.discount_value > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discount_value'],
        message: 'Percent discount cannot exceed 100',
      });
    }
  });
export type CreateCouponRequest = z.infer<typeof createCouponRequestSchema>;

// === Stock Validation & Orders ===
export const stockValidationItemSchema = z.object({
  product_id: uuidSchema,
  option_ids: z.array(uuidSchema).default([]),
});
export type StockValidationItem = z.infer<typeof stockValidationItemSchema>;

export const stockValidationRequestSchema = z.object({
  items: z.array(stockValidationItemSchema).min(1),
});
export type StockValidationRequest = z.infer<typeof stockValidationRequestSchema>;

export const unavailableItemSchema = z.object({
  product_id: uuidSchema,
  product_name: z.string().min(1),
  reason: z.string().min(1),
});
export type UnavailableItem = z.infer<typeof unavailableItemSchema>;

export const stockValidationResponseSchema = z.object({
  valid: z.boolean(),
  unavailable_items: z.array(unavailableItemSchema).default([]),
});
export type StockValidationResponse = z.infer<typeof stockValidationResponseSchema>;

export const orderItemOptionSnapshotSchema = z.object({
  group_name: z.string().min(1),
  option_id: uuidSchema,
  option_name: z.string().min(1),
  price_delta_idr: nonNegativeIntIdrSchema,
});
export type OrderItemOptionSnapshot = z.infer<typeof orderItemOptionSnapshotSchema>;

export const orderItemInputSchema = z.object({
  product_id: uuidSchema,
  option_ids: z.array(uuidSchema).default([]),
  quantity: z.number().int().min(1).max(20),
  optional_request: z.string().trim().max(140).nullable().optional(),
});
export type OrderItemInput = z.infer<typeof orderItemInputSchema>;

export const createOrderRequestSchema = z.object({
  table_code: z.string().trim().toUpperCase().regex(TABLE_CODE_REGEX),
  customer_name: z.string().trim().min(1).max(60),
  payment_method: paymentMethodSchema,
  coupon_code: z.string().trim().toUpperCase().regex(COUPON_CODE_REGEX).nullable().optional(),
  items: z.array(orderItemInputSchema).min(1),
});
export type CreateOrderRequest = z.infer<typeof createOrderRequestSchema>;

export const updateOrderItemsRequestSchema = z.object({
  table_code: z.string().trim().toUpperCase().regex(TABLE_CODE_REGEX).optional(),
  customer_name: z.string().trim().min(1).max(60).optional(),
  coupon_code: z.string().trim().toUpperCase().regex(COUPON_CODE_REGEX).nullable().optional(),
  items: z.array(orderItemInputSchema).min(1),
});
export type UpdateOrderItemsRequest = z.infer<typeof updateOrderItemsRequestSchema>;

export const orderItemDtoSchema = z.object({
  id: uuidSchema,
  order_id: uuidSchema,
  product_id: uuidSchema,
  category_name_snapshot: z.string().min(1),
  product_name_snapshot: z.string().min(1),
  unit_base_price_idr: nonNegativeIntIdrSchema,
  options_snapshot_json: z.array(orderItemOptionSnapshotSchema),
  unit_total_idr: nonNegativeIntIdrSchema,
  quantity: z.number().int().min(1).max(20),
  line_subtotal_idr: nonNegativeIntIdrSchema,
  optional_request: z.string().nullable(),
});
export type OrderItemDto = z.infer<typeof orderItemDtoSchema>;

export const invoiceDtoSchema = z.object({
  id: uuidSchema,
  order_id: uuidSchema,
  invoice_number: z.string().regex(INVOICE_NUMBER_REGEX),
  receipt_lookup_code: z.string().regex(SGC_CODE_REGEX),
  customer_name: z.string().min(1).max(60),
  table_code: z.string().regex(TABLE_CODE_REGEX),
  payment_method: paymentMethodSchema,
  subtotal_idr: nonNegativeIntIdrSchema,
  discount_idr: nonNegativeIntIdrSchema,
  service_charge_idr: nonNegativeIntIdrSchema,
  net_product_sales_idr: nonNegativeIntIdrSchema,
  tax_11_idr: nonNegativeIntIdrSchema,
  rounding_nominal_idr: nonNegativeIntIdrSchema,
  unique_payment_code_idr: uniquePaymentCodeIdrSchema.default(0),
  final_total_idr: nonNegativeIntIdrSchema,
  cash_received_idr: nonNegativeIntIdrSchema.nullable(),
  cash_change_idr: nonNegativeIntIdrSchema.nullable(),
  payment_reference: z.string().nullable(),
  cashier_user_id: uuidSchema,
  cashier_username: z.string().optional(),
  items_snapshot_json: z.array(orderItemDtoSchema),
  issued_at: z.string(),
});
export type InvoiceDto = z.infer<typeof invoiceDtoSchema>;

export const qrisChargeDtoSchema = z.object({
  provider: z.string().min(1),
  qr_payload: z.string().min(1),
  expires_at: z.string(),
  provider_ref: z.string().min(1),
  total_payable_idr: nonNegativeIntIdrSchema.optional(),
  unique_payment_code_idr: uniquePaymentCodeIdrSchema.optional(),
});
export type QrisChargeDto = z.infer<typeof qrisChargeDtoSchema>;

export const orderDtoSchema = z.object({
  id: uuidSchema,
  slip_code: z.string().regex(SGC_CODE_REGEX),
  receipt_lookup_code: z.string().regex(SGC_CODE_REGEX).nullable(),
  source: orderSourceSchema,
  table_code: z.string().regex(TABLE_CODE_REGEX),
  customer_name: z.string().min(1).max(60),
  order_status: orderStatusSchema,
  payment_status: paymentStatusSchema,
  payment_method: paymentMethodSchema,
  coupon_id: uuidSchema.nullable(),
  coupon_code_snapshot: z.string().nullable(),
  subtotal_idr: nonNegativeIntIdrSchema,
  discount_idr: nonNegativeIntIdrSchema,
  service_charge_idr: nonNegativeIntIdrSchema,
  taxable_idr: nonNegativeIntIdrSchema,
  tax_idr: nonNegativeIntIdrSchema,
  pre_rounding_total_idr: nonNegativeIntIdrSchema,
  rounding_adjustment_idr: nonNegativeIntIdrSchema,
  unique_payment_code_idr: uniquePaymentCodeIdrSchema.default(0),
  qris_wib_date: z.string().nullable().default(null),
  total_payable_idr: nonNegativeIntIdrSchema.optional(),
  final_total_idr: nonNegativeIntIdrSchema,
  cancel_reason: z.string().nullable(),
  expires_at: z.string(),
  paid_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  items: z.array(orderItemDtoSchema),
  invoice: invoiceDtoSchema.nullable().optional(),
  coupon_detached_reason: z.string().nullable().optional(),
  qris_charge: qrisChargeDtoSchema.nullable().optional(),
});
export type OrderDto = z.infer<typeof orderDtoSchema>;

// === Cashier Payment Verification & Status Transitions ===
export const verifyPaymentRequestSchema = z
  .object({
    availability_confirmed: z.literal(true, {
      message: 'Face-to-face item availability confirmation is required',
    }),
    confirmed_payment_method: paymentMethodSchema,
    apply_cash_rounding: z.boolean(),
    cash_received_idr: nonNegativeIntIdrSchema.nullable(),
    payment_reference: z.string().trim().max(64).nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.confirmed_payment_method === 'QR') {
      if (val.apply_cash_rounding) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['apply_cash_rounding'],
          message: 'Cash rounding (Dibuletin) is only allowed for CASH payments',
        });
      }
      if (val.cash_received_idr !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['cash_received_idr'],
          message: 'cash_received_idr must be null for QR payments',
        });
      }
    } else if (val.cash_received_idr === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cash_received_idr'],
        message: 'Manual cash_received_idr is required for CASH payments',
      });
    }
  });
export type VerifyPaymentRequest = z.infer<typeof verifyPaymentRequestSchema>;

export const denominationCountSchema = z.object({
  denomination: z.number().int().positive(),
  count: z.number().int().positive(),
});
export type VerifyPaymentDenomination = z.infer<typeof denominationCountSchema>;

export const verifyPaymentResponseSchema = z.object({
  order: orderDtoSchema,
  invoice: invoiceDtoSchema,
  denominations: z.array(denominationCountSchema).optional(),
  unbreakable_remainder_idr: nonNegativeIntIdrSchema.optional(),
});
export type VerifyPaymentResponse = z.infer<typeof verifyPaymentResponseSchema>;

export const updateOrderStatusRequestSchema = z
  .object({
    order_status: z.enum(['IN_PROGRESS', 'READY', 'COMPLETED', 'CANCELLED']),
    cancel_reason: z.string().trim().min(2).max(200).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.order_status === 'CANCELLED' && !val.cancel_reason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cancel_reason'],
        message: 'cancel_reason is required when cancelling an order',
      });
    }
  });
export type UpdateOrderStatusRequest = z.infer<typeof updateOrderStatusRequestSchema>;

// === Audit Logs ===
export const orderAuditLogDtoSchema = z.object({
  id: uuidSchema,
  order_id: uuidSchema,
  actor_type: actorTypeSchema,
  actor_user_id: uuidSchema.nullable(),
  actor_username: z.string().nullable().optional(),
  actor_full_name: z.string().default(''),
  actor_role: z.string().nullable(),
  action: z.string().min(1),
  before_snapshot_json: z.record(z.string(), z.unknown()).nullable(),
  after_snapshot_json: z.record(z.string(), z.unknown()).nullable(),
  metadata_json: z.record(z.string(), z.unknown()).nullable(),
  created_at: z.string(),
});
export type OrderAuditLogDto = z.infer<typeof orderAuditLogDtoSchema>;

export const productAuditLogDtoSchema = z.object({
  id: uuidSchema,
  product_id: uuidSchema,
  actor_user_id: uuidSchema.nullable(),
  actor_username: z.string().nullable().optional(),
  actor_full_name: z.string().default(''),
  actor_role: z.string().min(1),
  action: z.string().min(1),
  before_snapshot_json: z.record(z.string(), z.unknown()).nullable(),
  after_snapshot_json: z.record(z.string(), z.unknown()).nullable(),
  created_at: z.string(),
});
export type ProductAuditLogDto = z.infer<typeof productAuditLogDtoSchema>;

export const salesExportLogDtoSchema = z.object({
  id: uuidSchema,
  actor_user_id: uuidSchema.nullable(),
  actor_username: z.string().optional(),
  actor_full_name: z.string().default(''),
  period: salesPeriodSchema,
  filter_snapshot_json: z.record(z.string(), z.unknown()),
  invoice_count: z.number().int().min(0),
  total_revenue_idr: nonNegativeIntIdrSchema,
  total_rounding_nominal_idr: nonNegativeIntIdrSchema,
  exported_at: z.string(),
});
export type SalesExportLogDto = z.infer<typeof salesExportLogDtoSchema>;

export const staffAuditLogDtoSchema = z.object({
  id: uuidSchema,
  staff_id: uuidSchema.nullable(),
  target_username: z.string().min(1),
  actor_user_id: uuidSchema.nullable(),
  actor_username: z.string().min(1),
  actor_full_name: z.string().default(''),
  actor_role: z.string().min(1),
  action: z.string().min(1),
  summary: z.string().min(1),
  created_at: z.string(),
});
export type StaffAuditLogDto = z.infer<typeof staffAuditLogDtoSchema>;

export const auditDateModeSchema = z.enum(['ALL', 'SPECIFIC_DATE', 'DATE_RANGE']);
export type AuditDateMode = z.infer<typeof auditDateModeSchema>;

export const paginatedSalesExportHistoryResponseSchema = z.object({
  items: z.array(salesExportLogDtoSchema),
  page: z.number().int().min(1),
  page_size: z.number().int().min(1),
  total: z.number().int().min(0),
  total_pages: z.number().int().min(1),
});
export type PaginatedSalesExportHistoryResponse = z.infer<
  typeof paginatedSalesExportHistoryResponseSchema
>;

export const paginatedStaffAuditResponseSchema = z.object({
  items: z.array(staffAuditLogDtoSchema),
  page: z.number().int().min(1),
  page_size: z.number().int().min(1),
  total: z.number().int().min(0),
  total_pages: z.number().int().min(1),
});
export type PaginatedStaffAuditResponse = z.infer<typeof paginatedStaffAuditResponseSchema>;

export const deleteStaffResponseSchema = z.object({
  deleted: z.literal(true),
  id: uuidSchema,
  username: z.string().regex(USERNAME_REGEX),
});
export type DeleteStaffResponse = z.infer<typeof deleteStaffResponseSchema>;

export const deleteCouponResponseSchema = z.object({
  deleted: z.literal(true),
  id: uuidSchema,
  code: z.string().regex(COUPON_CODE_REGEX),
});
export type DeleteCouponResponse = z.infer<typeof deleteCouponResponseSchema>;

// === Admin Dashboard & Sales ===
export const revenueByCategoryItemSchema = z.object({
  category_name: z.string().min(1),
  amount_idr: nonNegativeIntIdrSchema,
});
export type RevenueByCategoryItem = z.infer<typeof revenueByCategoryItemSchema>;

export const revenueSeriesPointSchema = z.object({
  date_wib: z.string().min(1),
  total_revenue_idr: nonNegativeIntIdrSchema,
  rounding_nominal_idr: nonNegativeIntIdrSchema,
});
export type RevenueSeriesPoint = z.infer<typeof revenueSeriesPointSchema>;

export const topProductSalesSchema = z.object({
  product_id: uuidSchema,
  product_name: z.string().min(1),
  units_sold: z.number().int().min(0),
  revenue_idr: nonNegativeIntIdrSchema,
});
export type TopProductSales = z.infer<typeof topProductSalesSchema>;

export const dashboardResponseSchema = z.object({
  range: dashboardRangeSchema,
  date_from_wib: z.string().optional(),
  date_to_wib: z.string().optional(),
  total_revenue_idr: nonNegativeIntIdrSchema,
  net_shop_revenue_idr: nonNegativeIntIdrSchema,
  total_service_charge_idr: nonNegativeIntIdrSchema,
  total_tax_11_idr: nonNegativeIntIdrSchema,
  total_rounding_nominal_idr: nonNegativeIntIdrSchema,
  total_unique_payment_code_idr: nonNegativeIntIdrSchema.default(0),
  gross_collected_idr: nonNegativeIntIdrSchema,
  service_charge_idr: nonNegativeIntIdrSchema,
  total_products: z.number().int().min(0),
  all_time_completed_orders: z.number().int().min(0),
  revenue_series: z.array(revenueSeriesPointSchema),
  revenue_by_category: z.array(revenueByCategoryItemSchema),
  top_products: z.array(topProductSalesSchema),
  recent_orders: z.array(orderDtoSchema),
});
export type DashboardResponse = z.infer<typeof dashboardResponseSchema>;

export const salesSummaryResponseSchema = z.object({
  period: salesPeriodSchema,
  date_from_wib: z.string(),
  date_to_wib: z.string(),
  invoice_count: z.number().int().min(0),
  gross_subtotal_idr: nonNegativeIntIdrSchema,
  total_discount_idr: nonNegativeIntIdrSchema,
  net_product_sales_idr: nonNegativeIntIdrSchema,
  total_service_charge_idr: nonNegativeIntIdrSchema,
  total_rounding_nominal_idr: nonNegativeIntIdrSchema,
  net_shop_revenue_idr: nonNegativeIntIdrSchema,
  total_tax_11_idr: nonNegativeIntIdrSchema,
  total_unique_payment_code_idr: nonNegativeIntIdrSchema.default(0),
  gross_collected_idr: nonNegativeIntIdrSchema,
  total_revenue_idr: nonNegativeIntIdrSchema,
  payment_split: z.object({
    qr_total_idr: nonNegativeIntIdrSchema,
    cash_total_idr: nonNegativeIntIdrSchema,
  }),
  revenue_by_category: z.array(revenueByCategoryItemSchema),
  invoices: z.array(invoiceDtoSchema),
});
export type SalesSummaryResponse = z.infer<typeof salesSummaryResponseSchema>;

// === Staff Auth & Email-OTP Onboarding ===
export const staffUserDtoSchema = z.object({
  id: uuidSchema,
  username: z.string().regex(USERNAME_REGEX),
  email: z.string().email(),
  phone_number: z.string().regex(PHONE_ID_REGEX),
  full_name: z.string().min(1).max(120),
  role: staffRoleSchema,
  status: staffStatusSchema,
  email_verified_at: z.string().nullable(),
  created_at: z.string(),
  idle_timeout_seconds: z.number().int().positive().optional(),
  totp_enabled: z.boolean().default(false),
  totp_enrolled_at: z.string().nullable().default(null),
});
export type StaffUserDto = z.infer<typeof staffUserDtoSchema>;

export const loginRequestSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const loginChallengeResponseSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('AUTHENTICATED'),
    user: staffUserDtoSchema,
  }),
  z.object({
    status: z.literal('TOTP_REQUIRED'),
    challenge_token: z.string().min(1),
    expires_in_seconds: z.number().int().positive(),
    username: z.string().min(1),
    role: staffRoleSchema,
  }),
]);
export type LoginChallengeResponse = z.infer<typeof loginChallengeResponseSchema>;

export const adminTotpSetupResponseSchema = z.object({
  setup_token: z.string().min(1),
  expires_in_seconds: z.number().int().positive(),
  qr_code_data_url: z.string().min(1),
});
export type AdminTotpSetupResponse = z.infer<typeof adminTotpSetupResponseSchema>;

export const adminTotpConfirmRequestSchema = z.object({
  setup_token: z.string().min(1),
  totp_code: z.string().trim().regex(OTP_CODE_REGEX),
});
export type AdminTotpConfirmRequest = z.infer<typeof adminTotpConfirmRequestSchema>;

export const totpSetupVerifyResponseSchema = z.object({
  user: staffUserDtoSchema,
  backup_codes: z.array(z.string().min(8)).length(8),
});
export type TotpSetupVerifyResponse = z.infer<typeof totpSetupVerifyResponseSchema>;

export const totpLoginVerifyRequestSchema = z.object({
  challenge_token: z.string().min(1),
  code: z.string().trim().min(1).max(32),
  use_backup_code: z.boolean().default(false),
});
export type TotpLoginVerifyRequest = z.infer<typeof totpLoginVerifyRequestSchema>;

export const createStaffRequestSchema = z
  .object({
    email: z.string().trim().email(),
    phone_number: z.string().trim().regex(PHONE_ID_REGEX),
    username: z.string().trim().regex(USERNAME_REGEX),
    full_name: z.string().trim().min(1, 'Full Name is required.').max(120),
    role: staffRoleSchema,
    password: z.string().superRefine((pwd, ctx) => {
      if (!validatePasswordStrength(pwd).valid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'Password must be >= 10 chars with uppercase, lowercase, digit, and symbol',
        });
      }
    }),
    retype_password: z.string().min(1),
  })
  .superRefine((val, ctx) => {
    if (val.password !== val.retype_password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['retype_password'],
        message: 'Passwords do not match',
      });
    }
  });
export type CreateStaffRequest = z.infer<typeof createStaffRequestSchema>;

export const updateStaffRequestSchema = z.object({
  email: z.string().trim().email(),
  phone_number: z.string().trim().regex(PHONE_ID_REGEX),
  full_name: z.string().trim().min(1, 'Full Name is required.').max(120),
  role: staffRoleSchema.optional(),
});
export type UpdateStaffRequest = z.infer<typeof updateStaffRequestSchema>;

export const verifyOtpRequestSchema = z.object({
  otp_code: z.string().trim().regex(OTP_CODE_REGEX),
});
export type VerifyOtpRequest = z.infer<typeof verifyOtpRequestSchema>;

export const updateStaffStatusRequestSchema = z.object({
  status: z.enum(['ACTIVE', 'DEACTIVATED']),
});
export type UpdateStaffStatusRequest = z.infer<typeof updateStaffStatusRequestSchema>;

export const updateStaffRoleRequestSchema = z.object({
  role: staffRoleSchema,
});
export type UpdateStaffRoleRequest = z.infer<typeof updateStaffRoleRequestSchema>;

// === Realtime SSE Events ===
export const sseOrderEventSchema = z.object({
  type: z.enum([
    'ORDER_CREATED',
    'ORDER_UPDATED',
    'ORDER_PAID',
    'ORDER_STATUS_CHANGED',
    'ORDER_CANCELLED',
    'ORDER_AUTO_CANCELLED',
    'PRODUCT_AVAILABILITY_CHANGED',
  ]),
  order_id: uuidSchema.optional(),
  product_id: uuidSchema.optional(),
  timestamp: z.string(),
});
export type SseOrderEvent = z.infer<typeof sseOrderEventSchema>;
