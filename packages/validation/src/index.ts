import { MODULE_KEYS } from "@daljir/types";
import { z } from "zod";

/** An unknown timezone would make every date-based screen of that business fail. */
const timezoneSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "Unknown timezone");

export const businessTypeSchema = z.enum([
  "RETAIL",
  "WHOLESALE",
  "SUPERMARKET",
  "PHARMACY",
  "ELECTRONICS",
  "CLOTHING",
  "HARDWARE",
  "MOBILE",
  "AUTO_PARTS",
  "GENERAL_TRADING",
  "RESTAURANT",
  "MANUFACTURING",
  "AGRICULTURE",
  "DISTRIBUTION",
  "OTHER",
]);

export const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(10).max(128),
  phone: z.string().trim().min(7).max(32).optional(),
  invitationToken: z.string().min(16).optional(),
});

/** A person's own name and phone; the phone links them to WhatsApp (assistant, morning brief). */
export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z
    .string()
    .trim()
    .max(32)
    .refine((value) => value === "" || /^\+?[\d\s-]{7,31}$/.test(value), "Enter a full phone number")
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1).max(128),
});

export const createBusinessSchema = z.object({
  name: z.string().trim().min(2).max(160),
  type: businessTypeSchema,
  phone: z.string().trim().min(7).max(32).optional(),
  email: z.string().trim().email().toLowerCase().optional(),
  currency: z.string().trim().length(3).default("USD"),
  timezone: timezoneSchema.default("Africa/Mogadishu"),
  locale: z.enum(["en", "so"]).default("so"),
  /** The plan picked at setup; the default plan when left out. */
  planCode: z.string().trim().min(1).max(64).optional(),
  branch: z.object({
    name: z.string().trim().min(2).max(120),
    code: z.string().trim().min(1).max(32),
    address: z.string().trim().max(240).optional(),
    phone: z.string().trim().min(7).max(32).optional(),
  }),
  warehouse: z.object({
    name: z.string().trim().min(2).max(120),
    code: z.string().trim().min(1).max(32),
  }),
});

export const updateBusinessSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  type: businessTypeSchema.optional(),
  phone: z.string().trim().min(7).max(32).nullable().optional(),
  email: z.string().trim().email().toLowerCase().nullable().optional(),
  currency: z.string().trim().length(3).optional(),
  timezone: timezoneSchema.optional(),
  locale: z.enum(["en", "so"]).optional(),
  legalName: z.string().trim().min(2).max(200).nullable().optional(),
  taxNumber: z.string().trim().min(2).max(64).nullable().optional(),
  address: z.string().trim().min(2).max(300).nullable().optional(),
  country: z.string().trim().length(2).toUpperCase().optional(),
  logoUrl: z.string().url().startsWith("https://").max(500).nullable().optional(),
  financialYearStartMonth: z.number().int().min(1).max(12).optional(),
});

export const forgotPasswordSchema = z.object({ email: z.string().trim().email().toLowerCase() });

export const resetPasswordSchema = z.object({
  token: z.string().min(16).max(200),
  password: z.string().min(10).max(128),
});

export const switchBusinessSchema = z.object({ businessId: z.string().uuid() });

export const subscriptionPlanSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{2,40}$/, "Use lowercase letters, digits and dashes"),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional(),
  monthlyPrice: z.number().finite().nonnegative().multipleOf(0.01),
  currency: z.string().trim().length(3).toUpperCase().default("USD"),
  trialDays: z.number().int().min(0).max(365).default(0),
  graceDays: z.number().int().min(0).max(90).default(7),
  maxUsers: z.number().int().positive().nullable().default(null),
  maxBranches: z.number().int().positive().nullable().default(null),
  maxWarehouses: z.number().int().positive().nullable().default(null),
  maxProducts: z.number().int().positive().nullable().default(null),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
  features: z.array(z.enum(MODULE_KEYS)).min(1),
});

export const changeSubscriptionSchema = z.object({
  planCode: z.string().min(2).max(40),
  /** Paid-until date. Omit for a plan without an end date. */
  currentPeriodEnd: z.coerce.date().optional(),
  startTrial: z.boolean().default(false),
  reason: z.string().trim().min(3).max(300),
});

export const updateBusinessSettingsSchema = z.object({
  lowStockAlerts: z.boolean().optional(),
  inventoryValuationMethod: z.enum(["FIFO", "WEIGHTED_AVERAGE"]).optional(),
  enabledModules: z.array(z.enum(MODULE_KEYS)).min(1).optional(),
  quietHoursStart: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional(),
  quietHoursEnd: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional(),
});

export const inviteUserSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  roleId: z.string().min(1),
});

export const updateMembershipSchema = z.object({
  roleId: z.string().min(1).optional(),
  status: z.enum(["ACTIVE", "DISABLED"]).optional(),
});

export const createRoleSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(240).optional(),
  permissionKeys: z.array(z.string().min(1)).min(1),
});

export const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(240).nullable().optional(),
  permissionKeys: z.array(z.string().min(1)).min(1).optional(),
});

export const createBranchSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(1).max(32),
  address: z.string().trim().max(240).optional(),
  phone: z.string().trim().min(7).max(32).optional(),
  isDefault: z.boolean().optional(),
});

export const updateBranchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  code: z.string().trim().min(1).max(32).optional(),
  address: z.string().trim().max(240).nullable().optional(),
  phone: z.string().trim().min(7).max(32).nullable().optional(),
  isDefault: z.boolean().optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

export const createWarehouseSchema = z.object({
  branchId: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(1).max(32),
  isDefault: z.boolean().optional(),
});

export const updateWarehouseSchema = z.object({
  branchId: z.string().min(1).optional(),
  name: z.string().trim().min(2).max(120).optional(),
  code: z.string().trim().min(1).max(32).optional(),
  isDefault: z.boolean().optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(16),
});

// =====================================================================
// PHASE 2 — INVENTORY
// =====================================================================

/**
 * Limits match the database columns: money is Decimal(18,2), quantity is
 * Decimal(18,3). Without them Postgres rounds silently (a payment of 0.001
 * becomes a payment of 0.00) or fails on overflow.
 */
const MAX_AMOUNT = 9_999_999_999_999;
const money = () => z.number().finite().nonnegative().max(MAX_AMOUNT).multipleOf(0.01);
const positiveMoney = () => z.number().finite().positive().max(MAX_AMOUNT).multipleOf(0.01);
const quantity = () => z.number().finite().positive().max(MAX_AMOUNT).multipleOf(0.001);
/** Units of the second currency for one unit of the base currency, up to 6 decimals. */
const exchangeRate = () =>
  z
    .number()
    .finite()
    .positive()
    .max(10_000_000)
    .refine((value) => Number(value.toFixed(6)) === value, "Use at most 6 decimals");

/** Second currencies a till can take cash in. Books always stay in the base currency. */
export const SECOND_CURRENCIES = ["SOS", "SLSH", "USD", "KES", "ETB", "DJF"] as const;

/** Blueprint 17.3: cash, bank transfer, EVC Plus, ZAAD, SAHAL, card. MOBILE_MONEY stays for older records. */
export const PAYMENT_METHODS = [
  "CASH",
  "MOBILE_MONEY",
  "EVC_PLUS",
  "ZAAD",
  "SAHAL",
  "BANK_TRANSFER",
  "CARD",
  "CREDIT_NOTE",
  "OTHER",
] as const;
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);

/** One batch a stock line goes into or comes out of. Name it by id or by number. */
export const batchAllocationSchema = z
  .object({
    batchId: z.string().min(1).optional(),
    batchNumber: z.string().trim().min(1).max(64).optional(),
    expiryDate: z.coerce.date().optional(),
    manufactureDate: z.coerce.date().optional(),
    quantity: quantity(),
  })
  .refine((value) => Boolean(value.batchId || value.batchNumber), {
    message: "batchId or batchNumber is required",
    path: ["batchNumber"],
  });

/**
 * Batch or serial details for a line of a batch- or serial-tracked product.
 * Issues of batch products may leave `batches` out: stock then comes from the
 * batch that expires first.
 */
const trackingFields = {
  batches: z.array(batchAllocationSchema).min(1).max(100).optional(),
  serials: z.array(z.string().trim().min(1).max(100)).min(1).max(1000).optional(),
};
const nonNegativeQuantity = () => z.number().finite().nonnegative().max(MAX_AMOUNT).multipleOf(0.001);

export const createUnitSchema = z.object({
  name: z.string().trim().min(1).max(60),
  symbol: z.string().trim().min(1).max(16),
});

export const updateUnitSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  symbol: z.string().trim().min(1).max(16).optional(),
});

export const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(120),
  parentId: z.string().min(1).optional(),
  description: z.string().trim().max(240).optional(),
});

export const updateCategorySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  parentId: z.string().min(1).nullable().optional(),
  description: z.string().trim().max(240).nullable().optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

export const createProductSchema = z.object({
  categoryId: z.string().min(1).optional(),
  unitId: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(160),
  sku: z.string().trim().min(1).max(64),
  barcode: z.string().trim().min(1).max(64).optional(),
  description: z.string().trim().max(1000).optional(),
  costPrice: money().default(0),
  sellingPrice: positiveMoney(),
  taxRate: z.number().finite().min(0).max(100).default(0),
  trackStock: z.boolean().default(true),
  hasVariants: z.boolean().default(false),
  trackingMethod: z.enum(["NONE", "BATCH", "SERIAL"]).default("NONE"),
  isBundle: z.boolean().default(false),
  warrantyMonths: z.number().int().min(0).max(240).optional(),
  brandId: z.string().min(1).optional(),
  lowStockThreshold: nonNegativeQuantity().optional(),
});

export const updateProductSchema = z.object({
  categoryId: z.string().min(1).nullable().optional(),
  unitId: z.string().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(160).optional(),
  sku: z.string().trim().min(1).max(64).optional(),
  barcode: z.string().trim().min(1).max(64).nullable().optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  costPrice: money().optional(),
  sellingPrice: positiveMoney().optional(),
  taxRate: z.number().finite().min(0).max(100).optional(),
  trackStock: z.boolean().optional(),
  hasVariants: z.boolean().optional(),
  trackingMethod: z.enum(["NONE", "BATCH", "SERIAL"]).optional(),
  isBundle: z.boolean().optional(),
  warrantyMonths: z.number().int().min(0).max(240).nullable().optional(),
  brandId: z.string().min(1).nullable().optional(),
  lowStockThreshold: nonNegativeQuantity().nullable().optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

export const createProductVariantSchema = z.object({
  productId: z.string().min(1),
  name: z.string().trim().min(1).max(160),
  sku: z.string().trim().min(1).max(64),
  barcode: z.string().trim().min(1).max(64).optional(),
  costPrice: money().default(0),
  sellingPrice: positiveMoney(),
  attributes: z.record(z.string(), z.unknown()).default({}),
});

export const updateProductVariantSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  sku: z.string().trim().min(1).max(64).optional(),
  barcode: z.string().trim().min(1).max(64).nullable().optional(),
  costPrice: money().optional(),
  sellingPrice: positiveMoney().optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

// ---- Catalog (Phase 3) ----

export const createBrandSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
});

export const updateBrandSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

const attributeValue = z.string().trim().min(1).max(80);

export const createProductAttributeSchema = z.object({
  name: z.string().trim().min(1).max(80),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
  values: z.array(attributeValue).max(200).default([]),
});

export const updateProductAttributeSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});

export const addAttributeValueSchema = z.object({
  value: attributeValue,
  sortOrder: z.number().int().min(0).max(10_000).default(0),
});

export const createProductBarcodeSchema = z.object({
  code: z.string().trim().min(1).max(64),
  variantId: z.string().min(1).optional(),
  /** A pack barcode: scanning it means one of this pack unit. */
  productUnitId: z.string().min(1).optional(),
});

export const createProductImageSchema = z.object({
  url: z
    .string()
    .trim()
    .max(2000)
    .url()
    .refine((value) => value.startsWith("https://"), "Image URLs must use https"),
  altText: z.string().trim().max(200).optional(),
  variantId: z.string().min(1).optional(),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  isPrimary: z.boolean().default(false),
});

export const createProductUnitSchema = z.object({
  unitId: z.string().min(1),
  /** How many base units one of this unit holds, e.g. 12 for a dozen box. */
  conversionFactor: z.number().finite().positive().max(1_000_000).multipleOf(0.000001),
  sellingPrice: money().optional(),
});

export const setBundleItemsSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        variantId: z.string().min(1).optional(),
        quantity: quantity(),
      }),
    )
    .max(50),
});

// ---- Stock counts, reservations, locations (Phase 3) ----

export const createStockCountSchema = z.object({
  warehouseId: z.string().min(1),
  /** Count only these products. Omit to count every stocked line in the warehouse. */
  productIds: z.array(z.string().min(1)).min(1).max(2000).optional(),
  categoryId: z.string().min(1).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const updateStockCountItemsSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        countedQuantity: nonNegativeQuantity().nullable().optional(),
        /** Serial-tracked lines: every serial found on the shelf. */
        countedSerials: z.array(z.string().trim().min(1).max(100)).max(5000).optional(),
        notes: z.string().trim().max(300).nullable().optional(),
      }),
    )
    .min(1)
    .max(5000),
});

export const createReservationSchema = z.object({
  warehouseId: z.string().min(1),
  productId: z.string().min(1),
  variantId: z.string().min(1).optional(),
  quantity: quantity(),
  expiresAt: z.coerce
    .date()
    .refine((value) => value.getTime() > Date.now(), "expiresAt must be in the future")
    .optional(),
  referenceType: z.string().trim().min(1).max(40).optional(),
  referenceId: z.string().trim().min(1).max(64).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const createWarehouseLocationSchema = z.object({
  warehouseId: z.string().min(1),
  parentId: z.string().min(1).optional(),
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(120),
  type: z.enum(["ZONE", "AISLE", "SHELF", "BIN"]).default("BIN"),
});

export const updateWarehouseLocationSchema = z.object({
  parentId: z.string().min(1).nullable().optional(),
  code: z.string().trim().min(1).max(32).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  type: z.enum(["ZONE", "AISLE", "SHELF", "BIN"]).optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

export const createBatchSchema = z.object({
  warehouseId: z.string().min(1),
  productId: z.string().min(1),
  variantId: z.string().min(1).optional(),
  batchNumber: z.string().trim().min(1).max(64),
  expiryDate: z.coerce.date().optional(),
  manufactureDate: z.coerce.date().optional(),
  /** Opening stock in this batch. Posted as an OPENING_BALANCE movement at `costPrice`. */
  quantity: nonNegativeQuantity().default(0),
  costPrice: money().optional(),
});

export const stockAdjustmentItemSchema = z.object({
  productId: z.string().min(1),
  variantId: z.string().min(1).optional(),
  quantityDelta: z
    .number()
    .finite()
    .max(MAX_AMOUNT)
    .min(-MAX_AMOUNT)
    .multipleOf(0.001)
    .refine((value) => value !== 0, "quantityDelta must not be zero"),
  unitCost: money().optional(),
  ...trackingFields,
});

export const createStockAdjustmentSchema = z.object({
  warehouseId: z.string().min(1),
  reason: z.enum(["DAMAGE", "THEFT", "EXPIRY", "RECOUNT", "OTHER"]),
  reference: z.string().trim().max(64).optional(),
  notes: z.string().trim().max(500).optional(),
  items: z.array(stockAdjustmentItemSchema).min(1),
});

export const stockTransferItemSchema = z.object({
  productId: z.string().min(1),
  variantId: z.string().min(1).optional(),
  quantity: quantity(),
  ...trackingFields,
});

export const createStockTransferSchema = z.object({
  fromWarehouseId: z.string().min(1),
  toWarehouseId: z.string().min(1),
  reference: z.string().trim().max(64).optional(),
  notes: z.string().trim().max(500).optional(),
  items: z.array(stockTransferItemSchema).min(1),
});

export const receiveStockTransferSchema = z.object({
  notes: z.string().trim().max(500).optional(),
});

// =====================================================================
// PHASE 4 — CUSTOMERS & CREDIT
// =====================================================================

export const createCustomerSchema = z.object({
  type: z.enum(["INDIVIDUAL", "BUSINESS"]).default("INDIVIDUAL"),
  fullName: z.string().trim().min(2).max(160),
  phone: z.string().trim().min(7).max(32).optional(),
  email: z.string().trim().email().toLowerCase().optional(),
  address: z.string().trim().max(240).optional(),
  creditLimit: money().default(0),
  notes: z.string().trim().max(500).optional(),
  groupId: z.string().min(1).optional(),
});

export const updateCustomerSchema = z.object({
  type: z.enum(["INDIVIDUAL", "BUSINESS"]).optional(),
  fullName: z.string().trim().min(2).max(160).optional(),
  phone: z.string().trim().min(7).max(32).nullable().optional(),
  email: z.string().trim().email().toLowerCase().nullable().optional(),
  address: z.string().trim().max(240).nullable().optional(),
  creditLimit: money().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
  groupId: z.string().min(1).nullable().optional(),
});

export const createCustomerAddressSchema = z.object({
  label: z.string().trim().max(60).optional(),
  line1: z.string().trim().min(1).max(240),
  line2: z.string().trim().max(240).optional(),
  city: z.string().trim().max(120).optional(),
  region: z.string().trim().max(120).optional(),
  country: z.string().trim().max(120).optional(),
  isDefault: z.boolean().default(false),
});

export const createCustomerNoteSchema = z.object({
  note: z.string().trim().min(1).max(2000),
});

export const createDebtPaymentSchema = z.object({
  amount: positiveMoney(),
  method: paymentMethodSchema,
  reference: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(500).optional(),
  paidAt: z.coerce.date().optional(),
});

export const remindDebtSchema = z.object({
  channel: z.enum(["WHATSAPP", "SMS", "EMAIL", "IN_APP"]).optional(),
  message: z.string().trim().max(1000).optional(),
});

/**
 * Query `status` for GET /debts and GET /customers/:id/debts.
 *
 * PENDING / PARTIALLY_PAID / PAID / CANCELLED are stored settlement
 * statuses and filter the column.
 *
 * OVERDUE and DUE_TODAY are query aliases for the canonical calendar
 * predicates (dueDate + timezone + outstanding balance) — they are
 * NEVER stored. DUE_SOON is accepted here so the API can reject it
 * with a 422 naming the supported alternatives, instead of a generic
 * 400 enum error or a silently empty list.
 */
export const debtListStatusSchema = z.enum([
  "PENDING",
  "DUE_SOON",
  "DUE_TODAY",
  "OVERDUE",
  "PARTIALLY_PAID",
  "PAID",
  "CANCELLED",
]);

export const listDebtsQuerySchema = z.object({
  status: debtListStatusSchema.optional(),
});

// =====================================================================
// PHASE 3 — SALES & POS
// =====================================================================

export const saleItemInputSchema = z.object({
  productId: z.string().min(1),
  variantId: z.string().min(1).optional(),
  quantity: quantity(),
  /**
   * The price the till showed. The server charges its own catalogue price;
   * when this differs it refuses the sale (PRICE_CHANGED) instead of
   * silently charging another amount.
   */
  unitPrice: positiveMoney().optional(),
  discountAmount: money().default(0),
  /** Alternative to discountAmount: percent of the line subtotal. */
  discountPercent: z.number().finite().min(0).max(100).multipleOf(0.01).optional(),
  taxAmount: money().default(0),
  ...trackingFields,
});

export const createSaleSchema = z
  .object({
    branchId: z.string().min(1),
    warehouseId: z.string().min(1),
    customerId: z.string().min(1).optional(),
    type: z.enum(["CASH", "CREDIT"]).default("CASH"),
    items: z.array(saleItemInputSchema).min(1),
    discountAmount: money().default(0),
    notes: z.string().trim().max(500).optional(),
    dueDate: z.coerce.date().optional(),
  })
  .refine((data) => data.type !== "CREDIT" || Boolean(data.customerId), {
    message: "customerId is required for credit sales",
    path: ["customerId"],
  })
  .refine((data) => data.type !== "CREDIT" || Boolean(data.dueDate), {
    message: "dueDate is required for credit sales",
    path: ["dueDate"],
  });

export const salesReturnItemInputSchema = z.object({
  saleItemId: z.string().min(1),
  quantity: quantity(),
  /** Serial-tracked items: which units came back. Batches are worked out from the sale. */
  serials: trackingFields.serials,
});

export const createSalesReturnSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  items: z.array(salesReturnItemInputSchema).min(1),
  /** How money owed back is handed over. Default CASH. */
  refundMethod: paymentMethodSchema.optional(),
  /** Open cash drawer the refund comes out of (POS returns). */
  sessionId: z.string().min(1).optional(),
});

export const createSalePaymentSchema = z.object({
  amount: positiveMoney(),
  method: paymentMethodSchema,
  reference: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(500).optional(),
  paidAt: z.coerce.date().optional(),
});

/**
 * Query `status` for GET /invoices.
 *
 * DRAFT / ISSUED / PARTIALLY_PAID / PAID / VOID filter the stored column.
 * OVERDUE is a query alias for the canonical calendar predicate
 * (dueDate + timezone + amountDue > 0, status not in PAID/VOID) — it is
 * NEVER stored. Application code never writes `InvoiceStatus.OVERDUE`.
 */
export const invoiceListStatusSchema = z.enum(["DRAFT", "ISSUED", "PARTIALLY_PAID", "PAID", "OVERDUE", "VOID"]);

export const listInvoicesQuerySchema = z.object({
  status: invoiceListStatusSchema.optional(),
});

// =====================================================================
// PHASE 6 — PURCHASES
// =====================================================================

export const createSupplierSchema = z.object({
  name: z.string().trim().min(2).max(160),
  phone: z.string().trim().min(7).max(32).optional(),
  email: z.string().trim().email().toLowerCase().optional(),
  address: z.string().trim().max(240).optional(),
  contactPerson: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const updateSupplierSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  phone: z.string().trim().min(7).max(32).nullable().optional(),
  email: z.string().trim().email().toLowerCase().nullable().optional(),
  address: z.string().trim().max(240).nullable().optional(),
  contactPerson: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

export const purchaseOrderItemInputSchema = z.object({
  productId: z.string().min(1),
  variantId: z.string().min(1).optional(),
  quantity: quantity(),
  unitCost: positiveMoney(),
});

export const createPurchaseOrderSchema = z.object({
  supplierId: z.string().min(1),
  warehouseId: z.string().min(1),
  expectedAt: z.coerce.date().optional(),
  notes: z.string().trim().max(500).optional(),
  items: z.array(purchaseOrderItemInputSchema).min(1),
});

export const purchaseItemInputSchema = z.object({
  productId: z.string().min(1),
  variantId: z.string().min(1).optional(),
  quantity: quantity(),
  unitCost: positiveMoney(),
  ...trackingFields,
});

export const createPurchaseSchema = z.object({
  purchaseOrderId: z.string().min(1).optional(),
  supplierId: z.string().min(1),
  warehouseId: z.string().min(1),
  notes: z.string().trim().max(500).optional(),
  items: z.array(purchaseItemInputSchema).min(1),
});

export const createSupplierPaymentSchema = z.object({
  purchaseId: z.string().min(1).optional(),
  amount: positiveMoney(),
  method: paymentMethodSchema,
  reference: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(500).optional(),
  paidAt: z.coerce.date().optional(),
});

export const purchaseReturnItemInputSchema = z.object({
  purchaseItemId: z.string().min(1),
  quantity: quantity(),
  ...trackingFields,
});

export const createPurchaseReturnSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  items: z.array(purchaseReturnItemInputSchema).min(1),
});

export const createExpenseCategorySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  /** Expense account its expenses post to. */
  accountId: z.string().min(1).optional(),
});

export const updateExpenseCategorySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  accountId: z.string().min(1).nullable().optional(),
});

export const createExpenseSchema = z.object({
  categoryId: z.string().min(1),
  branchId: z.string().min(1).optional(),
  amount: positiveMoney(),
  description: z.string().trim().min(1).max(500),
  method: paymentMethodSchema.optional(),
  reference: z.string().trim().max(120).optional(),
  expenseDate: z.coerce.date().optional(),
});

export const updateExpenseSchema = z.object({
  categoryId: z.string().min(1).optional(),
  branchId: z.string().min(1).nullable().optional(),
  amount: positiveMoney().optional(),
  description: z.string().trim().min(1).max(500).optional(),
  method: paymentMethodSchema.nullable().optional(),
  reference: z.string().trim().max(120).nullable().optional(),
  expenseDate: z.coerce.date().optional(),
});

// =====================================================================
// PHASE 5 — AUTOMATION & MESSAGING
// =====================================================================

export const automationTriggerInputSchema = z.object({
  type: z.enum(["INVOICE_DUE_SOON", "INVOICE_DUE_TODAY", "INVOICE_OVERDUE", "LOW_STOCK", "MANUAL"]),
  offsetDays: z.number().int().optional(),
  config: z.record(z.string(), z.unknown()).default({}),
});

export const automationActionInputSchema = z.object({
  type: z.enum(["SEND_WHATSAPP", "SEND_SMS", "SEND_EMAIL", "CREATE_NOTIFICATION", "WEBHOOK"]),
  order: z.number().int().nonnegative().default(0),
  templateId: z.string().min(1).optional(),
  config: z.record(z.string(), z.unknown()).default({}),
});

export const createAutomationRuleSchema = z.object({
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(500).optional(),
  isActive: z.boolean().default(true),
  triggers: z.array(automationTriggerInputSchema).min(1),
  actions: z.array(automationActionInputSchema).min(1),
});

export const updateAutomationRuleSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  isActive: z.boolean().optional(),
  triggers: z.array(automationTriggerInputSchema).min(1).optional(),
  actions: z.array(automationActionInputSchema).min(1).optional(),
});

export const testAutomationRuleSchema = z.object({
  debtId: z.string().min(1).optional(),
});

export const createNotificationTemplateSchema = z.object({
  key: z.string().trim().min(1).max(80),
  channel: z.enum(["WHATSAPP", "SMS", "EMAIL", "IN_APP"]),
  subject: z.string().trim().max(160).optional(),
  body: z.string().trim().min(1).max(4000),
  variables: z.record(z.string(), z.unknown()).default({}),
  isActive: z.boolean().default(true),
});

export const updateNotificationTemplateSchema = z.object({
  subject: z.string().trim().max(160).nullable().optional(),
  body: z.string().trim().min(1).max(4000).optional(),
  variables: z.record(z.string(), z.unknown()).optional(),
  isActive: z.boolean().optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateBusinessInput = z.infer<typeof createBusinessSchema>;
export type UpdateBusinessInput = z.infer<typeof updateBusinessSchema>;
export type InviteUserInput = z.infer<typeof inviteUserSchema>;
export type CreateRoleInput = z.infer<typeof createRoleSchema>;
export type CreateBranchInput = z.infer<typeof createBranchSchema>;
export type CreateWarehouseInput = z.infer<typeof createWarehouseSchema>;

// Phase 2 — Inventory
export type CreateUnitInput = z.infer<typeof createUnitSchema>;
export type UpdateUnitInput = z.infer<typeof updateUnitSchema>;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type CreateProductVariantInput = z.infer<typeof createProductVariantSchema>;
export type UpdateProductVariantInput = z.infer<typeof updateProductVariantSchema>;
export type CreateBatchInput = z.infer<typeof createBatchSchema>;
export type StockAdjustmentItemInput = z.infer<typeof stockAdjustmentItemSchema>;
export type CreateStockAdjustmentInput = z.infer<typeof createStockAdjustmentSchema>;
export type StockTransferItemInput = z.infer<typeof stockTransferItemSchema>;
export type CreateStockTransferInput = z.infer<typeof createStockTransferSchema>;
export type ReceiveStockTransferInput = z.infer<typeof receiveStockTransferSchema>;

// Phase 4 — Customers & Credit
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
export type CreateCustomerAddressInput = z.infer<typeof createCustomerAddressSchema>;
export type CreateCustomerNoteInput = z.infer<typeof createCustomerNoteSchema>;
export type CreateDebtPaymentInput = z.infer<typeof createDebtPaymentSchema>;
export type RemindDebtInput = z.infer<typeof remindDebtSchema>;
export type ListDebtsQuery = z.infer<typeof listDebtsQuerySchema>;
export type DebtListStatus = z.infer<typeof debtListStatusSchema>;

// Phase 3 — Sales & POS
export type SaleItemInput = z.infer<typeof saleItemInputSchema>;
export type CreateSaleInput = z.infer<typeof createSaleSchema>;
export type SalesReturnItemInput = z.infer<typeof salesReturnItemInputSchema>;
export type CreateSalesReturnInput = z.infer<typeof createSalesReturnSchema>;
export type CreateSalePaymentInput = z.infer<typeof createSalePaymentSchema>;
export type ListInvoicesQuery = z.infer<typeof listInvoicesQuerySchema>;
export type InvoiceListStatus = z.infer<typeof invoiceListStatusSchema>;

// Phase 6 — Purchases
export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;
export type PurchaseOrderItemInput = z.infer<typeof purchaseOrderItemInputSchema>;
export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;
export type PurchaseItemInput = z.infer<typeof purchaseItemInputSchema>;
export type CreatePurchaseInput = z.infer<typeof createPurchaseSchema>;
export type CreateSupplierPaymentInput = z.infer<typeof createSupplierPaymentSchema>;
export type PurchaseReturnItemInput = z.infer<typeof purchaseReturnItemInputSchema>;
export type CreatePurchaseReturnInput = z.infer<typeof createPurchaseReturnSchema>;
export type CreateExpenseCategoryInput = z.infer<typeof createExpenseCategorySchema>;
export type UpdateExpenseCategoryInput = z.infer<typeof updateExpenseCategorySchema>;
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;

// Phase 5 — Automation & Messaging
export type AutomationTriggerInput = z.infer<typeof automationTriggerInputSchema>;
export type AutomationActionInput = z.infer<typeof automationActionInputSchema>;
export type CreateAutomationRuleInput = z.infer<typeof createAutomationRuleSchema>;
export type UpdateAutomationRuleInput = z.infer<typeof updateAutomationRuleSchema>;
export type TestAutomationRuleInput = z.infer<typeof testAutomationRuleSchema>;
export type CreateNotificationTemplateInput = z.infer<typeof createNotificationTemplateSchema>;
export type UpdateNotificationTemplateInput = z.infer<typeof updateNotificationTemplateSchema>;

// =====================================================================
// PHASE 7 — REPORTS & ANALYTICS
// =====================================================================

const REPORT_MAX_RANGE_DAYS = 366;
const REPORT_MAX_LIMIT = 200;
const REPORT_DEFAULT_LIMIT = 50;
const REPORT_MAX_PAGE = 10000;
const REPORT_MAX_TOP_N = 100;

function validateReportDateRange(data: { startDate?: Date; endDate?: Date }, ctx: z.RefinementCtx) {
  if (!data.startDate || !data.endDate) return;
  if (data.startDate.getTime() > data.endDate.getTime()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "startDate must be on or before endDate",
      path: ["endDate"],
    });
    return;
  }
  const rangeMs = data.endDate.getTime() - data.startDate.getTime();
  const maxMs = REPORT_MAX_RANGE_DAYS * 24 * 60 * 60 * 1000;
  if (rangeMs > maxMs) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Date range cannot exceed ${REPORT_MAX_RANGE_DAYS} days`,
      path: ["endDate"],
    });
  }
}

const reportGroupBySchema = z.enum(["day", "week", "month"]);
const reportPageSchema = z.coerce.number().int().positive().max(REPORT_MAX_PAGE).default(1);
const reportLimitSchema = z.coerce.number().int().positive().max(REPORT_MAX_LIMIT).default(REPORT_DEFAULT_LIMIT);
const reportTopNSchema = z.coerce.number().int().positive().max(REPORT_MAX_TOP_N).default(10);
const reportDateField = z.coerce.date().optional();

export const reportDashboardQuerySchema = z.object({
  asOf: reportDateField,
});

export const reportSalesQuerySchema = z
  .object({
    startDate: reportDateField,
    endDate: reportDateField,
    groupBy: reportGroupBySchema.default("day"),
    branchId: z.string().min(1).optional(),
    customerId: z.string().min(1).optional(),
    page: reportPageSchema,
    limit: reportLimitSchema,
  })
  .superRefine(validateReportDateRange);

export const reportSalesBreakdownQuerySchema = z
  .object({
    startDate: reportDateField,
    endDate: reportDateField,
    page: reportPageSchema,
    limit: reportLimitSchema,
  })
  .superRefine(validateReportDateRange);

export const reportTopProductsQuerySchema = z
  .object({
    startDate: reportDateField,
    endDate: reportDateField,
    sortBy: z.enum(["quantity", "revenue"]).default("revenue"),
    limit: reportTopNSchema,
  })
  .superRefine(validateReportDateRange);

export const reportInventoryValuationQuerySchema = z.object({
  warehouseId: z.string().min(1).optional(),
  page: reportPageSchema,
  limit: reportLimitSchema,
});

export const reportStockMovementSummaryQuerySchema = z
  .object({
    startDate: reportDateField,
    endDate: reportDateField,
    warehouseId: z.string().min(1).optional(),
  })
  .superRefine(validateReportDateRange);

export const reportLowStockQuerySchema = z.object({
  warehouseId: z.string().min(1).optional(),
  page: reportPageSchema,
  limit: reportLimitSchema,
});

export const reportExpiringBatchesQuerySchema = z.object({
  warehouseId: z.string().min(1).optional(),
  days: z.coerce.number().int().min(0).max(730).default(30),
  page: reportPageSchema,
  limit: reportLimitSchema,
});

export const reportSlowMovingQuerySchema = z.object({
  warehouseId: z.string().min(1).optional(),
  days: z.coerce.number().int().positive().max(365).default(30),
  page: reportPageSchema,
  limit: reportLimitSchema,
});

export const reportProfitQuerySchema = z
  .object({
    startDate: reportDateField,
    endDate: reportDateField,
    groupBy: reportGroupBySchema.default("day"),
  })
  .superRefine(validateReportDateRange);

export const reportProfitByProductQuerySchema = z
  .object({
    startDate: reportDateField,
    endDate: reportDateField,
    page: reportPageSchema,
    limit: reportLimitSchema,
  })
  .superRefine(validateReportDateRange);

export const reportAgingQuerySchema = z.object({
  asOf: reportDateField,
  page: reportPageSchema,
  limit: reportLimitSchema,
});

export const reportCollectionsQuerySchema = z
  .object({
    startDate: reportDateField,
    endDate: reportDateField,
  })
  .superRefine(validateReportDateRange);

export const reportPurchasesQuerySchema = z
  .object({
    startDate: reportDateField,
    endDate: reportDateField,
    groupBy: reportGroupBySchema.default("day"),
    supplierId: z.string().min(1).optional(),
    page: reportPageSchema,
    limit: reportLimitSchema,
  })
  .superRefine(validateReportDateRange);

export const reportExpensesQuerySchema = z
  .object({
    startDate: reportDateField,
    endDate: reportDateField,
    categoryId: z.string().min(1).optional(),
    page: reportPageSchema,
    limit: reportLimitSchema,
  })
  .superRefine(validateReportDateRange);

export const reportPayablesQuerySchema = z.object({
  supplierId: z.string().min(1).optional(),
  page: reportPageSchema,
  limit: reportLimitSchema,
});

export type ReportDashboardQuery = z.infer<typeof reportDashboardQuerySchema>;
export type ReportSalesQuery = z.infer<typeof reportSalesQuerySchema>;
export type ReportSalesBreakdownQuery = z.infer<typeof reportSalesBreakdownQuerySchema>;
export type ReportTopProductsQuery = z.infer<typeof reportTopProductsQuerySchema>;
export type ReportInventoryValuationQuery = z.infer<typeof reportInventoryValuationQuerySchema>;
export type ReportStockMovementSummaryQuery = z.infer<typeof reportStockMovementSummaryQuerySchema>;
export type ReportLowStockQuery = z.infer<typeof reportLowStockQuerySchema>;
export type ReportExpiringBatchesQuery = z.infer<typeof reportExpiringBatchesQuerySchema>;
export type ReportSlowMovingQuery = z.infer<typeof reportSlowMovingQuerySchema>;
export type ReportProfitQuery = z.infer<typeof reportProfitQuerySchema>;
export type ReportProfitByProductQuery = z.infer<typeof reportProfitByProductQuerySchema>;
export type ReportAgingQuery = z.infer<typeof reportAgingQuerySchema>;
export type ReportCollectionsQuery = z.infer<typeof reportCollectionsQuerySchema>;
export type ReportPurchasesQuery = z.infer<typeof reportPurchasesQuerySchema>;
export type ReportExpensesQuery = z.infer<typeof reportExpensesQuerySchema>;
export type ReportPayablesQuery = z.infer<typeof reportPayablesQuerySchema>;

// =====================================================================
// DALJIR ONE PHASE 4 — SALES AND POS
// =====================================================================

export const tenderSchema = z
  .object({
    method: paymentMethodSchema.refine((method) => method !== "CREDIT_NOTE", {
      message: "Credit notes are not a tender at the till",
    }),
    amount: positiveMoney(),
    reference: z.string().trim().max(120).optional(),
    /**
     * Cash in the business's second currency: `amount` is then in that currency, and
     * `exchangeRate` is the rate the till showed, so a changed rate is caught.
     */
    currency: z.enum(SECOND_CURRENCIES).optional(),
    exchangeRate: exchangeRate().optional(),
    /** A mobile-money request already paid at this till (POST /pos/mobile-charges); it is linked to the sale. */
    paymentRequestId: z.string().uuid().optional(),
  })
  .refine((tender) => !tender.currency || (tender.method === "CASH" && tender.exchangeRate !== undefined), {
    message: "Only cash can be in the second currency, with the rate the till used",
    path: ["currency"],
  });

const saleLines = z.array(saleItemInputSchema).min(1).max(500);
const clientTransactionId = z.string().regex(/^[\w-]{8,100}$/, "8-100 letters, digits, dashes or underscores");

/**
 * One checkout at a till. Tenders may be split across methods. Cash may be
 * more than what is owed (change is given back); other tenders may not.
 * Less than the total needs a customer, a due date and available credit.
 */
export const posCheckoutSchema = z.object({
  sessionId: z.string().min(1),
  clientTransactionId,
  customerId: z.string().min(1).optional(),
  items: saleLines,
  discountAmount: money().default(0),
  discountPercent: z.number().finite().min(0).max(100).multipleOf(0.01).optional(),
  tenders: z.array(tenderSchema).max(10).default([]),
  dueDate: z.coerce.date().optional(),
  notes: z.string().trim().max(500).optional(),
});

/** A checkout made while the till was offline, sent later. */
export const offlinePosTransactionSchema = posCheckoutSchema.extend({
  clientCreatedAt: z.coerce.date(),
});

export const posSyncSchema = z.object({
  transactions: z.array(offlinePosTransactionSchema).min(1).max(100),
});

/** A till saying it is alive and how many offline sales it still holds. */
export const posHeartbeatSchema = z.object({
  terminalId: z.string().uuid(),
  queued: z.number().int().min(0).max(100_000),
});

export const createPosTerminalSchema = z.object({
  name: z.string().trim().min(1).max(80),
  code: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .regex(/^[A-Za-z0-9_-]+$/, "Letters, digits, dashes and underscores only"),
  branchId: z.string().min(1),
  warehouseId: z.string().min(1),
});

export const updatePosTerminalSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  warehouseId: z.string().min(1).optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

export const openCashierSessionSchema = z.object({
  terminalId: z.string().min(1),
  openingFloat: money(),
});

export const closeCashierSessionSchema = z.object({
  countedCash: money(),
  closingNotes: z.string().trim().max(500).optional(),
});

export const resolvePosConflictSchema = z.object({
  /**
   * ACCEPT: record the sale anyway (a price conflict keeps the prices the
   * customer paid). RETRY: try again as sent, e.g. after stock arrived.
   * REJECT: do not record it.
   */
  action: z.enum(["ACCEPT", "RETRY", "REJECT"]),
  note: z.string().trim().max(500).optional(),
});

const salesOrderLine = z.object({
  productId: z.string().min(1),
  variantId: z.string().min(1).optional(),
  quantity: quantity(),
  discountAmount: money().default(0),
  discountPercent: z.number().finite().min(0).max(100).multipleOf(0.01).optional(),
});

export const createSalesOrderSchema = z.object({
  branchId: z.string().min(1),
  warehouseId: z.string().min(1),
  customerId: z.string().min(1).optional(),
  items: z.array(salesOrderLine).min(1).max(500),
  discountAmount: money().default(0),
  discountPercent: z.number().finite().min(0).max(100).multipleOf(0.01).optional(),
  validUntil: z.coerce.date().optional(),
  notes: z.string().trim().max(500).optional(),
});

export const updateSalesOrderSchema = createSalesOrderSchema
  .omit({ branchId: true, warehouseId: true })
  .partial()
  .extend({ customerId: z.string().min(1).nullable().optional() });

export const fulfilSalesOrderSchema = z.object({
  tenders: z.array(tenderSchema).max(10).default([]),
  dueDate: z.coerce.date().optional(),
  notes: z.string().trim().max(500).optional(),
});

export const cancelSalesOrderSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});

export const updateDiscountPolicySchema = z.object({
  maxDiscountPercent: z.number().finite().min(0).max(100).multipleOf(0.01).nullable(),
});

export type TenderInput = z.infer<typeof tenderSchema>;
export type CurrencySettingsInput = z.infer<typeof currencySettingsSchema>;
export type ZakatChoicesInput = z.infer<typeof zakatChoicesSchema>;
export type SaveZakatInput = z.infer<typeof saveZakatSchema>;
export type ZakatPaidInput = z.infer<typeof zakatPaidSchema>;
export type PosCheckoutInput = z.infer<typeof posCheckoutSchema>;
export type OfflinePosTransactionInput = z.infer<typeof offlinePosTransactionSchema>;
export type PosSyncInput = z.infer<typeof posSyncSchema>;
export type CreatePosTerminalInput = z.infer<typeof createPosTerminalSchema>;
export type UpdatePosTerminalInput = z.infer<typeof updatePosTerminalSchema>;
export type OpenCashierSessionInput = z.infer<typeof openCashierSessionSchema>;
export type CloseCashierSessionInput = z.infer<typeof closeCashierSessionSchema>;
export type ResolvePosConflictInput = z.infer<typeof resolvePosConflictSchema>;
export type CreateSalesOrderInput = z.infer<typeof createSalesOrderSchema>;
export type UpdateSalesOrderInput = z.infer<typeof updateSalesOrderSchema>;
export type FulfilSalesOrderInput = z.infer<typeof fulfilSalesOrderSchema>;
export type CancelSalesOrderInput = z.infer<typeof cancelSalesOrderSchema>;

// =====================================================================
// DALJIR ONE PHASE 5 — PURCHASING AND CRM
// =====================================================================

const purchaseRequestItemSchema = z.object({
  productId: z.string().min(1),
  variantId: z.string().min(1).optional(),
  quantity: quantity(),
  estimatedUnitCost: positiveMoney().optional(),
  notes: z.string().trim().max(240).optional(),
});

export const createPurchaseRequestSchema = z.object({
  warehouseId: z.string().min(1),
  neededBy: z.coerce.date().optional(),
  notes: z.string().trim().max(500).optional(),
  items: z.array(purchaseRequestItemSchema).min(1).max(500),
});

export const updatePurchaseRequestSchema = z.object({
  neededBy: z.coerce.date().nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  items: z.array(purchaseRequestItemSchema).min(1).max(500).optional(),
});

export const decidePurchaseRequestSchema = z.object({
  note: z.string().trim().max(500).optional(),
});

export const convertPurchaseRequestSchema = z.object({
  supplierId: z.string().min(1),
  expectedAt: z.coerce.date().optional(),
  /** Cost per request line; a line left out uses its estimate, else the product's cost price. */
  costs: z
    .array(z.object({ itemId: z.string().min(1), unitCost: positiveMoney() }))
    .max(500)
    .default([]),
});

export const createSupplierInvoiceSchema = z.object({
  purchaseId: z.string().min(1),
  invoiceNumber: z.string().trim().min(1).max(64),
  invoiceDate: z.coerce.date(),
  dueDate: z.coerce.date().optional(),
  billedAmount: money(),
  notes: z.string().trim().max(500).optional(),
});

export const approveSupplierInvoiceSchema = z.object({
  note: z.string().trim().max(500).optional(),
});

export const createCustomerGroupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).optional(),
});

export const updateCustomerGroupSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(240).nullable().optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

const calendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/** Calendar days in the business's own time zone, both included. */
export const statementQuerySchema = z
  .object({ from: calendarDay.optional(), to: calendarDay.optional() })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "from must be on or before to",
    path: ["from"],
  });

export type CreatePurchaseRequestInput = z.infer<typeof createPurchaseRequestSchema>;
export type UpdatePurchaseRequestInput = z.infer<typeof updatePurchaseRequestSchema>;
export type ConvertPurchaseRequestInput = z.infer<typeof convertPurchaseRequestSchema>;
export type CreateSupplierInvoiceInput = z.infer<typeof createSupplierInvoiceSchema>;
export type CreateCustomerGroupInput = z.infer<typeof createCustomerGroupSchema>;
export type UpdateCustomerGroupInput = z.infer<typeof updateCustomerGroupSchema>;

// =====================================================================
// DALJIR ONE PHASE 6 — FINANCE AND ACCOUNTING
// =====================================================================

const accountType = z.enum(["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"]);
const accountCode = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[A-Za-z0-9.-]+$/, "Letters, digits, dots and dashes only");

export const createLedgerAccountSchema = z.object({
  code: accountCode,
  name: z.string().trim().min(1).max(120),
  type: accountType,
  parentId: z.string().min(1).optional(),
  description: z.string().trim().max(240).optional(),
});

export const updateLedgerAccountSchema = z.object({
  code: accountCode.optional(),
  name: z.string().trim().min(1).max(120).optional(),
  parentId: z.string().min(1).nullable().optional(),
  description: z.string().trim().max(240).nullable().optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

const journalLine = z
  .object({
    accountId: z.string().min(1),
    debit: money().default(0),
    credit: money().default(0),
    description: z.string().trim().max(240).optional(),
  })
  .refine((line) => line.debit > 0 !== line.credit > 0, {
    message: "Each line is a debit or a credit",
    path: ["debit"],
  });

export const journalDraftSchema = z
  .object({
    entryDate: z.coerce.date(),
    memo: z.string().trim().max(500).optional(),
    lines: z.array(journalLine).min(2).max(200),
  })
  .refine(
    (entry) =>
      Math.round(entry.lines.reduce((sum, line) => sum + line.debit, 0) * 100) ===
      Math.round(entry.lines.reduce((sum, line) => sum + line.credit, 0) * 100),
    { message: "Debits and credits must be equal", path: ["lines"] },
  );

export const reverseJournalSchema = z.object({
  entryDate: z.coerce.date().optional(),
  memo: z.string().trim().max(500).optional(),
});

export const createPaymentAccountSchema = z.object({
  name: z.string().trim().min(1).max(80),
  type: z.enum(["CASH", "BANK", "MOBILE_MONEY"]),
  /** An existing asset account; none creates one under the chart. */
  accountId: z.string().min(1).optional(),
  methods: z.array(paymentMethodSchema).max(10).default([]),
});

export const updatePaymentAccountSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  methods: z.array(paymentMethodSchema).max(10).optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const ledgerRangeQuerySchema = z
  .object({ from: day.optional(), to: day.optional() })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "from must be on or before to",
    path: ["from"],
  });

export const ledgerAsOfQuerySchema = z.object({ asOf: day.optional() });

export type CreateLedgerAccountInput = z.infer<typeof createLedgerAccountSchema>;
export type UpdateLedgerAccountInput = z.infer<typeof updateLedgerAccountSchema>;
export type JournalDraftInput = z.infer<typeof journalDraftSchema>;
export type CreatePaymentAccountInput = z.infer<typeof createPaymentAccountSchema>;
export type UpdatePaymentAccountInput = z.infer<typeof updatePaymentAccountSchema>;

// ---------------------------------------------------------------------
// Phase 7 — Employees, activity and report exports
// ---------------------------------------------------------------------

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional();

export const employmentStatusSchema = z.enum(["ACTIVE", "ON_LEAVE", "SUSPENDED", "TERMINATED"]);

export const updateEmployeeSchema = z
  .object({
    jobTitle: optionalText(120),
    department: optionalText(120),
    phone: optionalText(40),
    hireDate: day.nullable().optional(),
    employmentStatus: employmentStatusSchema.optional(),
    roleId: z.string().uuid().optional(),
    notes: optionalText(2000),
  })
  .strict();

export const employeeAssignmentsSchema = z
  .object({
    branchIds: z.array(z.string().uuid()).max(100).default([]),
    warehouseIds: z.array(z.string().uuid()).max(200).default([]),
  })
  .strict();

export const activityQuerySchema = z
  .object({
    userId: z.string().uuid().optional(),
    action: z.string().trim().max(80).optional(),
    entityType: z.string().trim().max(80).optional(),
    from: day.optional(),
    to: day.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "from must be on or before to",
    path: ["from"],
  });

export const reportExportSchema = z
  .object({
    report: z.string().trim().min(1).max(80),
    rowCount: z.number().int().min(0).max(1_000_000),
    filters: z.record(z.string().max(80), z.string().max(200)).default({}),
  })
  .strict();

export type UpdateEmployeeInput = z.infer<typeof updateEmployeeSchema>;
export type EmployeeAssignmentsInput = z.infer<typeof employeeAssignmentsSchema>;
export type ActivityQuery = z.infer<typeof activityQuerySchema>;
export type ReportExportInput = z.infer<typeof reportExportSchema>;

// ---------------------------------------------------------------------
// Phase 8 — Integrations
// ---------------------------------------------------------------------

export const WEBHOOK_EVENTS = [
  "sale.completed",
  "sale.returned",
  "payment.received",
  "payment_request.succeeded",
  "payment_request.failed",
  "customer.created",
] as const;

/** Permissions an API key may carry. Always also limited to what its creator holds. */
export const API_KEY_SCOPES = [
  "inventory.read",
  "customers.read",
  "customers.create",
  "sales.read",
  "debts.read",
  "debts.collect",
  "reports.read",
] as const;

const httpsUrl = z
  .string()
  .trim()
  .url()
  .max(500)
  .refine((value) => value.startsWith("https://"), "Use an https:// address");
const secret = z.string().trim().min(1).max(500);
const providerId = z.string().trim().min(1).max(120);

/**
 * A Somali mobile number in international form without "+": 61xxxxxxx,
 * 061xxxxxxx, +252 61 xxx xxxx and 00252… all become 25261xxxxxxx.
 */
export function normalizePhone(raw: string) {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 10 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 9 && /^[67]/.test(digits)) digits = `252${digits}`;
  return digits;
}

export const payerPhoneSchema = z
  .string()
  .trim()
  .min(7)
  .max(20)
  .transform(normalizePhone)
  .refine((value) => /^\d{9,15}$/.test(value), "Enter a mobile number");

export const createIntegrationAccountSchema = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("WAAFIPAY"),
    name: z.string().trim().min(1).max(80).default("WaafiPay"),
    config: z.object({ merchantUid: providerId, apiUserId: providerId, baseUrl: httpsUrl.optional() }).strict(),
    secrets: z.object({ apiKey: secret }).strict(),
  }),
  z.object({
    provider: z.literal("SANDBOX_PAYMENTS"),
    name: z.string().trim().min(1).max(80).default("Test payments"),
    config: z.object({}).strict().default({}),
    secrets: z.object({}).strict().default({}),
  }),
  z.object({
    provider: z.literal("WHATSAPP_CLOUD"),
    name: z.string().trim().min(1).max(80).default("WhatsApp"),
    config: z
      .object({
        phoneNumberId: providerId,
        apiVersion: z
          .string()
          .regex(/^v\d+\.\d+$/)
          .optional(),
      })
      .strict(),
    secrets: z.object({ accessToken: secret, appSecret: secret, verifyToken: secret }).strict(),
  }),
  z.object({
    provider: z.literal("SMS_HTTP"),
    name: z.string().trim().min(1).max(80).default("SMS"),
    config: z.object({ apiUrl: httpsUrl, senderId: z.string().trim().max(20).optional() }).strict(),
    secrets: z.object({ apiKey: secret }).strict(),
  }),
]);

export const updateIntegrationAccountSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    status: z.enum(["ACTIVE", "DISABLED"]).optional(),
    /** Replaces the settings; checked against the provider's shape. */
    config: z.record(z.string(), z.string().max(500)).optional(),
    /** Replaces the secrets when given. */
    secrets: z.record(z.string(), z.string().max(500)).optional(),
  })
  .strict();

export const testIntegrationAccountSchema = z.object({ to: payerPhoneSchema.optional() }).strict();

export const createPaymentRequestSchema = z
  .object({
    debtId: z.string().uuid(),
    /** Defaults to the whole outstanding amount. */
    amount: positiveMoney().optional(),
    method: z.enum(["EVC_PLUS", "ZAAD", "SAHAL", "MOBILE_MONEY"]),
    payerPhone: payerPhoneSchema,
    accountId: z.string().uuid().optional(),
  })
  .strict();

/** The choices behind a zakat calculation; the figures come from the books (ADR-0020). */
export const zakatChoicesSchema = z
  .object({
    valuation: z.enum(["COST", "SELLING"]),
    nisabBasis: z.enum(["GOLD", "SILVER"]),
    /** Price of one gram of gold (24 carat) or silver, in the base currency, on the zakat day. */
    metalPricePerGram: z.number().finite().positive().max(1_000_000),
    yearBasis: z.enum(["LUNAR", "SOLAR"]).default("LUNAR"),
    includeDoubtful: z.boolean().default(false),
    otherAssets: money().default(0),
    otherLiabilities: money().default(0),
  })
  .strict();

export const saveZakatSchema = zakatChoicesSchema.extend({ notes: z.string().trim().max(1000).optional() }).strict();

export const zakatPaidSchema = z.object({ amount: positiveMoney(), paidAt: z.coerce.date().optional() }).strict();

/** The second currency and today's rate. Null turns it off; the history of rates is kept. */
export const currencySettingsSchema = z
  .object({
    secondCurrency: z.enum(SECOND_CURRENCIES).nullable(),
    rate: exchangeRate().optional(),
    roundingStep: positiveMoney().optional(),
  })
  .strict()
  .refine((input) => input.secondCurrency === null || input.rate !== undefined, {
    message: "Enter the rate for the second currency",
    path: ["rate"],
  });

/** Asks a customer at the till to approve a payment on their phone, before the sale is recorded. */
export const posMobileChargeSchema = z
  .object({
    sessionId: z.string().uuid(),
    amount: positiveMoney(),
    method: z.enum(["EVC_PLUS", "ZAAD", "SAHAL", "MOBILE_MONEY"]),
    payerPhone: payerPhoneSchema,
    customerId: z.string().uuid().optional(),
  })
  .strict();

export const resolvePaymentRequestSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("SUCCEEDED"), providerTransactionId: z.string().trim().min(1).max(120) }).strict(),
  z.object({ outcome: z.literal("FAILED"), reason: z.string().trim().min(3).max(300) }).strict(),
]);

export const paymentRequestQuerySchema = z.object({
  status: z.enum(["PENDING", "PROCESSING", "SUCCEEDED", "FAILED", "UNKNOWN", "CANCELLED"]).optional(),
  debtId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const createWebhookEndpointSchema = z
  .object({
    url: z.string().trim().url().max(500),
    description: z.string().trim().max(200).optional(),
    events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).max(WEBHOOK_EVENTS.length),
  })
  .strict();

export const updateWebhookEndpointSchema = z
  .object({
    url: z.string().trim().url().max(500).optional(),
    description: z.string().trim().max(200).nullable().optional(),
    events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).max(WEBHOOK_EVENTS.length).optional(),
    status: z.enum(["ACTIVE", "DISABLED"]).optional(),
  })
  .strict();

export const webhookDeliveryQuerySchema = z.object({
  endpointId: z.string().uuid().optional(),
  status: z.enum(["PENDING", "SUCCEEDED", "FAILED", "DEAD"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const createApiKeySchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z.array(z.enum(API_KEY_SCOPES)).min(1).max(API_KEY_SCOPES.length),
    expiresInDays: z.number().int().min(1).max(730).optional(),
  })
  .strict();

export type CreateIntegrationAccountInput = z.infer<typeof createIntegrationAccountSchema>;
export type UpdateIntegrationAccountInput = z.infer<typeof updateIntegrationAccountSchema>;
export type CreatePaymentRequestInput = z.infer<typeof createPaymentRequestSchema>;
export type PosMobileChargeInput = z.infer<typeof posMobileChargeSchema>;
export type ResolvePaymentRequestInput = z.infer<typeof resolvePaymentRequestSchema>;
export type CreateWebhookEndpointInput = z.infer<typeof createWebhookEndpointSchema>;
export type UpdateWebhookEndpointInput = z.infer<typeof updateWebhookEndpointSchema>;
export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;

/** Query of a list on the external API. */
export const externalListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const externalStockQuerySchema = externalListQuerySchema.extend({
  warehouseId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
});

export const externalSalesQuerySchema = externalListQuerySchema.extend({
  /** ISO date-times; sales from (inclusive) and before (exclusive). */
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  customerId: z.string().uuid().optional(),
});

export const externalDebtsQuerySchema = externalListQuerySchema.extend({
  customerId: z.string().uuid().optional(),
  open: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
});

// ---------------------------------------------------------------------
// Phase 9 — AI and intelligence
// ---------------------------------------------------------------------

export const insightsQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((value) => [7, 14, 30, 90].includes(value), "Use 7, 14, 30 or 90")
    .default(7),
});

export const forecastQuerySchema = z.object({
  horizon: z.coerce.number().int().min(7).max(60).default(14),
  warehouseId: z.string().uuid().optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const reorderQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
  leadTimeDays: z.coerce.number().int().min(1).max(120).default(7),
  coverDays: z.coerce.number().int().min(1).max(180).default(14),
  /** Include products that do not need ordering. */
  all: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});

export const reorderPurchaseOrderSchema = z
  .object({
    supplierId: z.string().uuid(),
    warehouseId: z.string().uuid(),
    items: z
      .array(
        z.object({
          productId: z.string().uuid(),
          quantity: z.number().positive().max(1_000_000),
          unitCost: positiveMoney(),
        }),
      )
      .min(1)
      .max(200),
  })
  .strict();

export const findingsQuerySchema = z.object({
  status: z.enum(["OPEN", "DISMISSED", "RESOLVED"]).optional(),
  kind: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const reviewFindingSchema = z
  .object({ status: z.enum(["DISMISSED", "RESOLVED", "OPEN"]), note: z.string().trim().max(500).optional() })
  .strict();

export const assistantMessageSchema = z
  .object({ content: z.string().trim().min(1).max(2000), locale: z.enum(["en", "so"]).default("en") })
  .strict();

export type ReorderPurchaseOrderInput = z.infer<typeof reorderPurchaseOrderSchema>;

export const overviewQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((value) => [7, 30, 90].includes(value), "Use 7, 30 or 90")
    .default(30),
});
export type OverviewQuery = z.infer<typeof overviewQuerySchema>;

export const overviewModuleSchema = z.enum([
  "products",
  "inventory",
  "sales",
  "purchases",
  "customers",
  "employees",
  "finance",
]);
