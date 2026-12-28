/** The one response contract (blueprint 10.6). Extra `meta` keys are endpoint-specific totals. */
export type ApiMeta = { page?: number; limit?: number; total?: number; [extra: string]: unknown };

export type ApiSuccess<T> = {
  success: true;
  data: T;
  meta?: ApiMeta;
};

export type ApiErrorBody = {
  code: string;
  message: string;
  details?: unknown;
};

export type ApiFailure = {
  success: false;
  error: ApiErrorBody;
  meta?: Record<string, unknown>;
};

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export type BusinessStatus = "ACTIVE" | "SUSPENDED";

export type BusinessType =
  | "RETAIL"
  | "WHOLESALE"
  | "SUPERMARKET"
  | "PHARMACY"
  | "ELECTRONICS"
  | "CLOTHING"
  | "HARDWARE"
  | "MOBILE"
  | "AUTO_PARTS"
  | "GENERAL_TRADING"
  | "RESTAURANT"
  | "MANUFACTURING"
  | "AGRICULTURE"
  | "DISTRIBUTION"
  | "OTHER";

export type PermissionKey =
  | "sales.create"
  | "sales.read"
  | "sales.update"
  | "sales.delete"
  | "inventory.create"
  | "inventory.read"
  | "inventory.adjust"
  | "inventory.transfer"
  | "customers.create"
  | "customers.read"
  | "customers.update"
  | "debts.read"
  | "debts.collect"
  | "debts.remind"
  | "purchases.create"
  | "purchases.read"
  | "reports.read"
  | "expenses.create"
  | "expenses.read"
  | "users.invite"
  | "users.manage"
  | "settings.manage"
  | "automation.manage"
  | "pos.manage"
  | "pos.discount_override"
  | "purchases.approve"
  | "accounting.read"
  | "accounting.manage"
  | "employees.read"
  | "audit.read"
  | "reports.export"
  | "integrations.manage"
  | "ai.use";

export type RoleSlug =
  | "owner"
  | "admin"
  | "manager"
  | "accountant"
  | "cashier"
  | "sales_staff"
  | "inventory_manager"
  | "warehouse_staff"
  | "viewer";

export type PlatformRole = "USER" | "SUPER_ADMIN";

export type AuthUser = {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: "ACTIVE" | "DISABLED" | "PENDING";
  platformRole: PlatformRole;
};

export type MembershipSummary = {
  id: string;
  businessId: string;
  businessName: string;
  businessStatus: BusinessStatus;
  roleId: string;
  roleName: string;
  roleSlug: string;
  permissions: PermissionKey[];
  logoUrl: string | null;
  /** Modules this tenant switched on AND its plan includes. Navigation is built from this. */
  modules: ModuleKey[];
};

/** Business modules a tenant can switch on or off, subject to its plan. */
export const MODULE_KEYS = [
  "products",
  "inventory",
  "sales",
  "pos",
  "purchases",
  "customers",
  "expenses",
  "reports",
  "automation",
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

export type SubscriptionStatus = "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELLED" | "EXPIRED";

export type SessionPayload = {
  user: AuthUser;
  memberships: MembershipSummary[];
  currentMembership: MembershipSummary | null;
};

// =====================================================================
// PHASE 2 — INVENTORY
// =====================================================================

export type CategoryStatus = "ACTIVE" | "ARCHIVED";
export type ProductStatus = "ACTIVE" | "ARCHIVED";
export type ProductVariantStatus = "ACTIVE" | "ARCHIVED";
export type StockMovementType =
  | "PURCHASE_IN"
  | "SALE_OUT"
  | "ADJUSTMENT_IN"
  | "ADJUSTMENT_OUT"
  | "TRANSFER_IN"
  | "TRANSFER_OUT"
  | "RETURN_IN"
  | "RETURN_OUT"
  | "OPENING_BALANCE";
export type StockAdjustmentReason = "DAMAGE" | "THEFT" | "EXPIRY" | "RECOUNT" | "OTHER";
export type StockAdjustmentStatus = "PENDING" | "APPLIED" | "CANCELLED";
export type StockTransferStatus = "PENDING" | "IN_TRANSIT" | "COMPLETED" | "CANCELLED";

export type UnitSummary = {
  id: string;
  businessId: string;
  name: string;
  symbol: string;
};

export type CategorySummary = {
  id: string;
  businessId: string;
  name: string;
  parentId: string | null;
  description: string | null;
  status: CategoryStatus;
};

export type ProductSummary = {
  id: string;
  businessId: string;
  categoryId: string | null;
  unitId: string | null;
  name: string;
  sku: string;
  barcode: string | null;
  costPrice: string;
  sellingPrice: string;
  taxRate: string;
  trackStock: boolean;
  hasVariants: boolean;
  trackingMethod: TrackingMethod;
  isBundle: boolean;
  warrantyMonths: number | null;
  brandId: string | null;
  lowStockThreshold: string | null;
  status: ProductStatus;
  /** List only: the primary photo. */
  imageUrl?: string | null;
  /** List only: units on hand in the warehouses the member may see; null when stock is not tracked. */
  stockOnHand?: string | null;
};

export type TrackingMethod = "NONE" | "BATCH" | "SERIAL";
export type InventoryValuationMethod = "FIFO" | "WEIGHTED_AVERAGE";

export type BrandSummary = {
  id: string;
  name: string;
  description: string | null;
  status: "ACTIVE" | "ARCHIVED";
  productCount?: number;
};

export type StockCountStatus = "DRAFT" | "POSTED" | "CANCELLED";

export type StockCountListItem = {
  id: string;
  countNumber: string;
  status: StockCountStatus;
  warehouse: { id: string; name: string };
  itemCount: number;
  createdAt: string;
  postedAt: string | null;
};

export type StockCountLine = {
  id: string;
  productId: string;
  variantId: string | null;
  batchId: string | null;
  expectedQuantity: string;
  countedQuantity: string | null;
  countedSerials: string[];
  postedSystemQuantity: string | null;
  variance: string | null;
  notes: string | null;
  product: { id: string; name: string; sku: string; trackingMethod: TrackingMethod };
  variant: { id: string; name: string; sku: string } | null;
  batch: { id: string; batchNumber: string; expiryDate: string | null } | null;
};

export type StockCountDetail = Omit<StockCountListItem, "itemCount" | "warehouse"> & {
  warehouse: { id: string; name: string; code: string };
  notes: string | null;
  adjustmentId: string | null;
  items: StockCountLine[];
};

export type ReconciliationIssueSummary = {
  check: string;
  warehouseId: string | null;
  productId: string | null;
  variantId: string | null;
  batchId: string | null;
  expected: string;
  actual: string;
  productName: string | null;
  productSku: string | null;
  warehouseName: string | null;
  batchNumber: string | null;
};

export type ReconciliationRunSummary = {
  id: string;
  status: "OK" | "MISMATCH";
  issueCount: number;
  issues: ReconciliationIssueSummary[];
  createdAt: string;
};

export type ProductVariantSummary = {
  id: string;
  businessId: string;
  productId: string;
  name: string;
  sku: string;
  barcode: string | null;
  costPrice: string;
  sellingPrice: string;
  attributes: Record<string, unknown>;
  status: ProductVariantStatus;
};

export type BatchSummary = {
  id: string;
  businessId: string;
  warehouseId: string;
  productId: string;
  variantId: string | null;
  batchNumber: string;
  expiryDate: string | null;
  quantity: string;
  costPrice: string | null;
};

export type StockLevelSummary = {
  id: string;
  businessId: string;
  warehouseId: string;
  productId: string;
  variantId: string | null;
  quantity: string;
  reservedQuantity: string;
  reorderLevel: string | null;
};

export type StockMovementSummary = {
  id: string;
  businessId: string;
  warehouseId: string;
  productId: string;
  variantId: string | null;
  batchId: string | null;
  type: StockMovementType;
  quantity: string;
  unitCost: string | null;
  referenceType: string | null;
  referenceId: string | null;
  reason: string | null;
  performedById: string | null;
  createdAt: string;
};

export type StockAdjustmentSummary = {
  id: string;
  businessId: string;
  warehouseId: string;
  reason: StockAdjustmentReason;
  reference: string | null;
  notes: string | null;
  status: StockAdjustmentStatus;
  createdById: string | null;
  createdAt: string;
};

export type StockAdjustmentItemSummary = {
  id: string;
  adjustmentId: string;
  productId: string;
  variantId: string | null;
  quantityDelta: string;
  unitCost: string | null;
  movementId: string | null;
};

export type StockTransferSummary = {
  id: string;
  businessId: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  status: StockTransferStatus;
  reference: string | null;
  notes: string | null;
  requestedById: string | null;
  completedAt: string | null;
  createdAt: string;
};

export type StockTransferItemSummary = {
  id: string;
  transferId: string;
  productId: string;
  variantId: string | null;
  quantity: string;
  outboundMovementId: string | null;
  inboundMovementId: string | null;
};

// =====================================================================
// PHASE 4 — CUSTOMERS & CREDIT
// =====================================================================

export type CustomerType = "INDIVIDUAL" | "BUSINESS";
export type CustomerStatus = "ACTIVE" | "ARCHIVED";
export type DebtStatus = "PENDING" | "DUE_SOON" | "DUE_TODAY" | "OVERDUE" | "PARTIALLY_PAID" | "PAID" | "CANCELLED";

export type CustomerSummary = {
  id: string;
  businessId: string;
  type: CustomerType;
  fullName: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  creditLimit: string;
  currentBalance: string;
  status: CustomerStatus;
  groupId: string | null;
  /** In lists: how far the customer can be trusted with credit, from how they paid before. */
  trust?: { grade: TrustGrade; score: number | null };
};

export type TrustGrade = "NEW" | "GOOD" | "FAIR" | "RISKY";

export type TrustReason =
  | { code: "NEW" }
  | { code: "ON_TIME"; count: number }
  | { code: "LATE"; count: number; averageDays: number }
  | { code: "OVERDUE"; count: number; amount: string; days: number };

export type CustomerTrustSummary = {
  customerId: string;
  grade: TrustGrade;
  score: number | null;
  debts: number;
  onTime: number;
  late: number;
  overdue: number;
  overdueAmount: string;
  outstanding: string;
  suggestedLimit: string | null;
  reasons: TrustReason[];
  creditLimit: string;
};

export type CustomerAddressSummary = {
  id: string;
  customerId: string;
  label: string | null;
  line1: string;
  line2: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  isDefault: boolean;
};

export type CustomerNoteSummary = {
  id: string;
  customerId: string;
  authorId: string | null;
  note: string;
  createdAt: string;
};

export type CustomerDebtSummary = {
  id: string;
  businessId: string;
  customerId: string;
  invoiceId: string;
  principalAmount: string;
  amountPaid: string;
  outstandingAmount: string;
  dueDate: string;
  status: DebtStatus;
  remindersSent: number;
  lastReminderAt: string | null;
};

export type DebtPaymentSummary = {
  id: string;
  businessId: string;
  debtId: string;
  amount: string;
  method: PaymentMethod;
  reference: string | null;
  collectedById: string | null;
  paidAt: string;
  notes: string | null;
};

// =====================================================================
// PHASE 3 — SALES & POS
// =====================================================================

export type SaleType = "CASH" | "CREDIT";
export type SaleStatus = "DRAFT" | "COMPLETED" | "VOIDED";
export type InvoiceStatus = "DRAFT" | "ISSUED" | "PARTIALLY_PAID" | "PAID" | "OVERDUE" | "VOID";
export type PaymentMethod =
  "CASH" | "MOBILE_MONEY" | "EVC_PLUS" | "ZAAD" | "SAHAL" | "BANK_TRANSFER" | "CARD" | "CREDIT_NOTE" | "OTHER";
export type PaymentStatus = "PENDING" | "COMPLETED" | "FAILED" | "REVERSED" | "REFUNDED";
/** RECEIPT: money in. REFUND: money handed back on a return. */
export type PaymentKind = "RECEIPT" | "REFUND";
export type SaleChannel = "BACK_OFFICE" | "POS" | "SALES_ORDER";
export type SalesReturnStatus = "PENDING" | "COMPLETED" | "CANCELLED";

export type SaleSummary = {
  id: string;
  businessId: string;
  branchId: string;
  warehouseId: string;
  customerId: string | null;
  cashierId: string | null;
  saleNumber: string;
  type: SaleType;
  status: SaleStatus;
  channel: SaleChannel;
  sessionId: string | null;
  terminalId: string | null;
  salesOrderId: string | null;
  clientTransactionId: string | null;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  soldAt: string;
};

export type SaleItemSummary = {
  id: string;
  saleId: string;
  productId: string;
  variantId: string | null;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  costPriceSnapshot: string | null;
  movementId: string | null;
};

export type InvoiceSummary = {
  id: string;
  businessId: string;
  saleId: string;
  customerId: string | null;
  invoiceNumber: string;
  status: InvoiceStatus;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  amountPaid: string;
  amountDue: string;
  dueDate: string | null;
  issuedAt: string;
  paidAt: string | null;
};

export type PaymentSummary = {
  id: string;
  businessId: string;
  invoiceId: string | null;
  customerId: string | null;
  method: PaymentMethod;
  kind: PaymentKind;
  amount: string;
  status: PaymentStatus;
  sessionId: string | null;
  salesReturnId: string | null;
  reference: string | null;
  /** Cash in the second currency: what was handed over and the rate. `amount` is the base currency. */
  tenderCurrency?: string | null;
  tenderAmount?: string | null;
  exchangeRate?: string | null;
  receivedById: string | null;
  paidAt: string;
};

export type PaymentAllocationSummary = {
  id: string;
  paymentId: string;
  invoiceId: string | null;
  debtId: string | null;
  amount: string;
};

export type SalesReturnSummary = {
  id: string;
  businessId: string;
  saleId: string;
  customerId: string | null;
  returnNumber: string;
  reason: string | null;
  status: SalesReturnStatus;
  totalAmount: string;
  processedById: string | null;
  returnedAt: string;
};

export type SalesReturnItemSummary = {
  id: string;
  returnId: string;
  saleItemId: string;
  productId: string;
  variantId: string | null;
  quantity: string;
  unitPrice: string;
  totalAmount: string;
  movementId: string | null;
};

// =====================================================================
// PHASE 6 — PURCHASES
// =====================================================================

export type SupplierStatus = "ACTIVE" | "ARCHIVED";
export type PurchaseOrderStatus = "DRAFT" | "SENT" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CANCELLED";
export type PurchaseStatus = "PENDING" | "COMPLETED" | "CANCELLED";
export type PurchaseReturnStatus = "PENDING" | "COMPLETED" | "CANCELLED";

export type SupplierSummary = {
  id: string;
  businessId: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  contactPerson: string | null;
  status: SupplierStatus;
  currentBalance: string;
};

export type PurchaseOrderSummary = {
  id: string;
  businessId: string;
  supplierId: string;
  warehouseId: string;
  orderNumber: string;
  status: PurchaseOrderStatus;
  subtotal: string;
  taxAmount: string;
  totalAmount: string;
  expectedAt: string | null;
  orderedById: string | null;
};

export type PurchaseOrderItemSummary = {
  id: string;
  orderId: string;
  productId: string;
  variantId: string | null;
  quantity: string;
  unitCost: string;
  totalCost: string;
};

export type PurchaseSummary = {
  id: string;
  businessId: string;
  purchaseOrderId: string | null;
  supplierId: string;
  warehouseId: string;
  purchaseNumber: string;
  status: PurchaseStatus;
  subtotal: string;
  taxAmount: string;
  totalAmount: string;
  amountPaid: string;
  amountDue: string;
  receivedById: string | null;
  receivedAt: string;
};

export type PurchaseItemSummary = {
  id: string;
  purchaseId: string;
  productId: string;
  variantId: string | null;
  quantity: string;
  unitCost: string;
  totalCost: string;
  movementId: string | null;
};

export type SupplierPaymentSummary = {
  id: string;
  businessId: string;
  supplierId: string;
  purchaseId: string | null;
  amount: string;
  method: PaymentMethod;
  reference: string | null;
  paidById: string | null;
  paidAt: string;
};

export type PurchaseReturnSummary = {
  id: string;
  businessId: string;
  purchaseId: string;
  supplierId: string;
  returnNumber: string;
  status: PurchaseReturnStatus;
  totalAmount: string;
  reason: string | null;
  processedById: string | null;
  returnedAt: string;
};

export type PurchaseReturnItemSummary = {
  id: string;
  returnId: string;
  purchaseItemId: string;
  productId: string;
  variantId: string | null;
  quantity: string;
  unitCost: string;
  totalAmount: string;
  movementId: string | null;
};

export type ExpenseCategorySummary = {
  id: string;
  businessId: string;
  name: string;
  description: string | null;
  /** The expense account its spending posts to; none means General expenses. */
  accountId: string | null;
};

export type ExpenseSummary = {
  id: string;
  businessId: string;
  categoryId: string;
  branchId: string | null;
  amount: string;
  description: string;
  method: PaymentMethod | null;
  reference: string | null;
  paidById: string | null;
  expenseDate: string;
};

// =====================================================================
// PHASE 5 — AUTOMATION & MESSAGING
// =====================================================================

export type AutomationTriggerType =
  "INVOICE_DUE_SOON" | "INVOICE_DUE_TODAY" | "INVOICE_OVERDUE" | "LOW_STOCK" | "MANUAL";
export type AutomationActionType = "SEND_WHATSAPP" | "SEND_SMS" | "SEND_EMAIL" | "CREATE_NOTIFICATION" | "WEBHOOK";
export type AutomationExecutionStatus = "PENDING" | "RUNNING" | "SUCCESS" | "FAILED" | "SKIPPED";
export type ScheduledJobStatus = "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
export type NotificationChannel = "WHATSAPP" | "SMS" | "EMAIL" | "IN_APP";
export type NotificationStatus = "PENDING" | "SENT" | "DELIVERED" | "FAILED" | "READ";
export type MessageDeliveryStatus = "QUEUED" | "SENT" | "DELIVERED" | "FAILED" | "UNDELIVERED";

export type AutomationRuleSummary = {
  id: string;
  businessId: string;
  name: string;
  description: string | null;
  isActive: boolean;
};

export type AutomationTriggerSummary = {
  id: string;
  ruleId: string;
  type: AutomationTriggerType;
  offsetDays: number | null;
  config: Record<string, unknown>;
};

export type AutomationActionSummary = {
  id: string;
  ruleId: string;
  type: AutomationActionType;
  order: number;
  templateId: string | null;
  config: Record<string, unknown>;
};

export type AutomationExecutionSummary = {
  id: string;
  businessId: string;
  ruleId: string;
  triggerId: string | null;
  debtId: string | null;
  stockLevelId: string | null;
  status: AutomationExecutionStatus;
  idempotencyKey: string;
  attempt: number;
  error: string | null;
  executedAt: string | null;
};

export type ScheduledJobSummary = {
  id: string;
  businessId: string;
  type: string;
  payload: Record<string, unknown>;
  status: ScheduledJobStatus;
  runAt: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  idempotencyKey: string;
  completedAt: string | null;
};

export type NotificationTemplateSummary = {
  id: string;
  businessId: string;
  key: string;
  channel: NotificationChannel;
  subject: string | null;
  body: string;
  variables: Record<string, unknown>;
  isActive: boolean;
  version: number;
};

export type NotificationSummary = {
  id: string;
  businessId: string;
  customerId: string | null;
  userId: string | null;
  templateId: string | null;
  executionId: string | null;
  channel: NotificationChannel;
  title: string | null;
  body: string;
  status: NotificationStatus;
  readAt: string | null;
  sentAt: string | null;
};

export type NotificationLogSummary = {
  id: string;
  notificationId: string;
  channel: NotificationChannel;
  provider: string | null;
  status: MessageDeliveryStatus;
  providerMessageId: string | null;
  errorMessage: string | null;
  deliveredAt: string | null;
};

export type WhatsAppMessageSummary = {
  id: string;
  businessId: string;
  notificationId: string | null;
  toPhone: string;
  templateName: string | null;
  content: string;
  status: MessageDeliveryStatus;
  providerMessageId: string | null;
  errorMessage: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
};

export type SMSMessageSummary = {
  id: string;
  businessId: string;
  notificationId: string | null;
  toPhone: string;
  content: string;
  status: MessageDeliveryStatus;
  providerMessageId: string | null;
  errorMessage: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
};

export type EmailMessageSummary = {
  id: string;
  businessId: string;
  notificationId: string | null;
  toEmail: string;
  subject: string | null;
  content: string;
  status: MessageDeliveryStatus;
  providerMessageId: string | null;
  errorMessage: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
};

// =====================================================================
// DALJIR ONE PHASE 4 — SALES AND POS
// =====================================================================

export type PosTerminalStatus = "ACTIVE" | "ARCHIVED";
export type CashierSessionStatus = "OPEN" | "CLOSED";
export type SalesOrderStatus = "QUOTATION" | "CONFIRMED" | "FULFILLED" | "CANCELLED";
export type PosTransactionStatus = "SYNCED" | "CONFLICT" | "REJECTED";
export type PosConflictType =
  "PRICE_CHANGED" | "INSUFFICIENT_STOCK" | "SESSION_CLOSED" | "CASHIER_SUSPENDED" | "INVALID_CONFIGURATION";

export type PosTerminalSummary = {
  id: string;
  branchId: string;
  warehouseId: string;
  name: string;
  code: string;
  status: PosTerminalStatus;
  branchName: string | null;
  warehouseName: string | null;
  /** When the till last reported in, and how many offline sales it held then. */
  lastSyncAt: string | null;
  lastSyncQueued: number | null;
};

export type SessionPaymentTotal = { method: PaymentMethod; received: string; refunded: string };

export type CashierSessionSummary = {
  id: string;
  terminalId: string;
  terminalName: string | null;
  cashierId: string;
  cashierName: string | null;
  status: CashierSessionStatus;
  openingFloat: string;
  expectedCash: string | null;
  countedCash: string | null;
  cashVariance: string | null;
  closingNotes: string | null;
  openedAt: string;
  closedAt: string | null;
};

export type CashierSessionDetail = CashierSessionSummary & {
  salesCount: number;
  salesTotal: string;
  /** Float + cash received - cash refunded, so far. */
  cashInDrawer: string;
  payments: SessionPaymentTotal[];
};

export type ReceiptLine = {
  name: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
};

export type ReceiptSnapshot = {
  businessName: string;
  branchName: string | null;
  terminalName: string | null;
  cashierName: string | null;
  customerName: string | null;
  saleNumber: string;
  invoiceNumber: string | null;
  currency: string;
  soldAt: string;
  lines: ReceiptLine[];
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  payments: Array<{
    method: PaymentMethod;
    amount: string;
    reference: string | null;
    /** Cash handed over in the second currency. `amount` is its value in the base currency. */
    tenderCurrency?: string;
    tenderAmount?: string;
  }>;
  tendered: string;
  change: string;
  amountDue: string;
  offline: boolean;
  /** Total, change and amount due in the business's second currency, at the rate of the sale. */
  second?: { currency: string; rate: string; totalAmount: string; change: string; amountDue: string };
};

/** The business's second currency at the till (ADR-0019). */
export type CurrencySettings = {
  baseCurrency: string;
  secondCurrency: string | null;
  /** Units of the second currency for one unit of the base currency. */
  rate: string | null;
  /** Change in the second currency is rounded to this note. */
  roundingStep: string | null;
  rateSetAt: string | null;
  rateSetBy: string | null;
};

/** Business zakat (ADR-0020). Money in the base currency. */
export type ZakatFigures = {
  cash: string;
  inventoryCost: string;
  inventorySelling: string;
  receivablesGood: string;
  receivablesDoubtful: string;
  payables: string;
};

export type ZakatChoices = {
  valuation: "COST" | "SELLING";
  nisabBasis: "GOLD" | "SILVER";
  metalPricePerGram: number;
  yearBasis: "LUNAR" | "SOLAR";
  includeDoubtful: boolean;
  otherAssets: number;
  otherLiabilities: number;
};

export type ZakatResult = {
  inventory: string;
  receivables: string;
  assets: string;
  liabilities: string;
  zakatableAmount: string;
  nisabAmount: string;
  rate: string;
  reachesNisab: boolean;
  zakatDue: string;
};

export type ZakatCalculationSummary = {
  id: string;
  createdAt: string;
  createdBy: string | null;
  figures: ZakatFigures;
  choices: Omit<ZakatChoices, "metalPricePerGram" | "otherAssets" | "otherLiabilities"> & {
    metalPricePerGram: string;
    otherAssets: string;
    otherLiabilities: string;
  };
  zakatableAmount: string;
  nisabAmount: string;
  rate: string;
  reachesNisab: boolean;
  zakatDue: string;
  notes: string | null;
  paidAmount: string | null;
  paidAt: string | null;
};

export type ExchangeRateSummary = {
  id: string;
  currency: string;
  rate: string;
  setBy: string | null;
  createdAt: string;
};

export type ReceiptSummary = {
  id: string;
  saleId: string;
  receiptNumber: string;
  printCount: number;
  lastPrintedAt: string | null;
  issuedAt: string;
  snapshot: ReceiptSnapshot;
};

export type SalesOrderItemSummary = {
  id: string;
  productId: string;
  variantId: string | null;
  productName: string | null;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  reservationId: string | null;
};

export type SalesOrderSummary = {
  id: string;
  branchId: string;
  warehouseId: string;
  customerId: string | null;
  customerName: string | null;
  orderNumber: string;
  status: SalesOrderStatus;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  validUntil: string | null;
  notes: string | null;
  confirmedAt: string | null;
  fulfilledAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  saleId: string | null;
  createdAt: string;
};

export type SalesOrderDetail = SalesOrderSummary & { items: SalesOrderItemSummary[] };

export type PosTransactionSummary = {
  id: string;
  clientTransactionId: string;
  terminalId: string | null;
  sessionId: string | null;
  cashierId: string | null;
  cashierName: string | null;
  status: PosTransactionStatus;
  clientCreatedAt: string;
  saleId: string | null;
  conflictType: PosConflictType | null;
  conflictDetail: string | null;
  resolution: string | null;
  resolvedAt: string | null;
  receivedAt: string;
  totalAmount: string | null;
};

/** One line of the outcome of `/pos/sync`, in the order the device sent them. */
export type PosSyncResult = {
  clientTransactionId: string;
  status: PosTransactionStatus;
  saleId: string | null;
  saleNumber: string | null;
  conflictType: PosConflictType | null;
  message: string | null;
};

/** What a till downloads to keep selling while offline. */
export type PosCatalogItem = {
  productId: string;
  variantId: string | null;
  name: string;
  sku: string | null;
  barcodes: string[];
  unitPrice: string;
  taxRate: string;
  trackStock: boolean;
  isBundle: boolean;
  trackingMethod: string;
  available: string | null;
  /** For the till's product grid. Older cached catalogues lack these. */
  categoryId?: string | null;
  categoryName?: string | null;
  imageUrl?: string | null;
};

export type PosCatalog = {
  terminalId: string;
  warehouseId: string;
  currency: string;
  maxDiscountPercent: string | null;
  canOverrideDiscount: boolean;
  generatedAt: string;
  items: PosCatalogItem[];
};

// =====================================================================
// DALJIR ONE PHASE 5 — PURCHASING AND CRM
// =====================================================================

export type PurchaseRequestStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED" | "CONVERTED" | "CANCELLED";
export type SupplierInvoiceStatus = "MATCHED" | "VARIANCE" | "APPROVED";
export type CustomerGroupStatus = "ACTIVE" | "ARCHIVED";

export type PurchaseRequestItemSummary = {
  id: string;
  productId: string;
  variantId: string | null;
  productName: string;
  quantity: string;
  estimatedUnitCost: string | null;
  notes: string | null;
};

export type PurchaseRequestSummary = {
  id: string;
  warehouseId: string;
  warehouseName: string | null;
  requestNumber: string;
  status: PurchaseRequestStatus;
  neededBy: string | null;
  notes: string | null;
  requestedById: string | null;
  requestedByName: string | null;
  submittedAt: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  purchaseOrderId: string | null;
  purchaseOrderNumber: string | null;
  estimatedTotal: string | null;
  createdAt: string;
};

export type PurchaseRequestDetail = PurchaseRequestSummary & { items: PurchaseRequestItemSummary[] };

export type SupplierInvoiceSummary = {
  id: string;
  supplierId: string;
  supplierName: string | null;
  purchaseId: string;
  purchaseNumber: string | null;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  billedAmount: string;
  receivedAmount: string;
  orderedAmount: string | null;
  variance: string;
  status: SupplierInvoiceStatus;
  notes: string | null;
  approvedAt: string | null;
  createdAt: string;
};

export type CustomerGroupSummary = {
  id: string;
  name: string;
  description: string | null;
  status: CustomerGroupStatus;
  customerCount: number;
};

export type StatementEntryType =
  "SALE" | "RETURN" | "PAYMENT" | "REFUND" | "PURCHASE" | "PURCHASE_RETURN" | "SUPPLIER_PAYMENT";

export type StatementLine = {
  date: string;
  type: StatementEntryType;
  reference: string;
  description: string | null;
  /** Increases what is owed (to the business for a customer, to the supplier for a supplier). */
  debit: string;
  credit: string;
  balance: string;
};

export type AccountStatement = {
  party: { id: string; name: string; phone: string | null; email: string | null; address: string | null };
  business: { name: string; currency: string };
  /** Calendar days (YYYY-MM-DD) in the business's time zone, both included. */
  from: string;
  to: string;
  openingBalance: string;
  totalDebit: string;
  totalCredit: string;
  closingBalance: string;
  lines: StatementLine[];
};

// =====================================================================
// DALJIR ONE PHASE 6 — FINANCE AND ACCOUNTING
// =====================================================================

export type LedgerAccountType = "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";
export type LedgerAccountStatus = "ACTIVE" | "ARCHIVED";
export type JournalStatus = "DRAFT" | "POSTED";
export type JournalSource =
  | "MANUAL"
  | "SALE"
  | "SALE_RETURN"
  | "CUSTOMER_PAYMENT"
  | "CUSTOMER_REFUND"
  | "PURCHASE"
  | "PURCHASE_RETURN"
  | "SUPPLIER_PAYMENT"
  | "SUPPLIER_INVOICE"
  | "EXPENSE"
  | "STOCK_MOVEMENT"
  | "CASH_DRAWER"
  | "REVERSAL";
export type PaymentAccountType = "CASH" | "BANK" | "MOBILE_MONEY";

export type LedgerAccountSummary = {
  id: string;
  code: string;
  name: string;
  type: LedgerAccountType;
  systemKey: string | null;
  parentId: string | null;
  description: string | null;
  status: LedgerAccountStatus;
  /** On the account's normal side: debit for assets and expenses, credit for the rest. */
  balance: string;
};

export type AccountingPeriodSummary = {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  status: "OPEN" | "CLOSED";
  closedAt: string | null;
  entryCount: number;
};

export type JournalLineSummary = {
  id: string;
  lineNo: number;
  accountId: string;
  accountCode: string;
  accountName: string;
  debit: string;
  credit: string;
  description: string | null;
  partyType: string | null;
  partyId: string | null;
};

export type JournalEntrySummary = {
  id: string;
  entryNumber: string | null;
  entryDate: string;
  status: JournalStatus;
  source: JournalSource;
  sourceId: string | null;
  memo: string | null;
  totalDebit: string;
  totalCredit: string;
  reversesId: string | null;
  reversedById: string | null;
  periodName: string | null;
  postedAt: string | null;
  createdByName: string | null;
};

export type JournalEntryDetail = JournalEntrySummary & { lines: JournalLineSummary[] };

export type PaymentAccountSummary = {
  id: string;
  name: string;
  type: PaymentAccountType;
  accountId: string;
  accountName: string;
  methods: PaymentMethod[];
  status: LedgerAccountStatus;
  balance: string;
};

export type TrialBalanceRow = {
  accountId: string;
  code: string;
  name: string;
  type: LedgerAccountType;
  debit: string;
  credit: string;
};

export type TrialBalance = {
  asOf: string;
  rows: TrialBalanceRow[];
  totalDebit: string;
  totalCredit: string;
  balanced: boolean;
};

export type GeneralLedgerLine = {
  entryId: string;
  entryNumber: string | null;
  date: string;
  source: JournalSource;
  memo: string | null;
  description: string | null;
  debit: string;
  credit: string;
  balance: string;
};

export type GeneralLedger = {
  account: { id: string; code: string; name: string; type: LedgerAccountType };
  from: string;
  to: string;
  openingBalance: string;
  closingBalance: string;
  lines: GeneralLedgerLine[];
};

export type StatementSectionRow = { accountId: string; code: string; name: string; amount: string };
export type StatementSection = { rows: StatementSectionRow[]; total: string };

export type ProfitAndLoss = {
  from: string;
  to: string;
  income: StatementSection;
  costOfSales: StatementSection;
  grossProfit: string;
  expenses: StatementSection;
  netProfit: string;
};

export type BalanceSheet = {
  asOf: string;
  assets: StatementSection;
  liabilities: StatementSection;
  equity: StatementSection;
  /** Income less expenses to date, not yet moved into retained earnings. */
  currentEarnings: string;
  totalLiabilitiesAndEquity: string;
  balanced: boolean;
};

export type CashFlowRow = { key: string; amount: string };

export type CashFlow = {
  from: string;
  to: string;
  openingCash: string;
  inflows: CashFlowRow[];
  outflows: CashFlowRow[];
  netChange: string;
  closingCash: string;
};

export type LedgerCheck = {
  key: "LEDGER_BALANCED" | "RECEIVABLES" | "PAYABLES" | "INVENTORY" | "PENDING_DOCUMENTS";
  ok: boolean;
  ledger: string;
  subledger: string;
  difference: string;
};

export type LedgerHealth = { checkedAt: string; checks: LedgerCheck[]; pending: number };

// ---------------------------------------------------------------------
// Phase 7 — Employees, activity and analytics
// ---------------------------------------------------------------------

export type EmploymentStatus = "ACTIVE" | "ON_LEAVE" | "SUSPENDED" | "TERMINATED";

export type EmployeeSummary = {
  id: string;
  membershipId: string;
  userId: string;
  employeeCode: string;
  fullName: string;
  email: string;
  phone: string | null;
  jobTitle: string | null;
  department: string | null;
  hireDate: string | null;
  employmentStatus: EmploymentStatus;
  endedAt: string | null;
  notes: string | null;
  role: { id: string; name: string; slug: string };
  membershipStatus: "ACTIVE" | "DISABLED";
  lastLoginAt: string | null;
  /** True for owners and admins, who always work everywhere. */
  unrestricted: boolean;
  branches: Array<{ id: string; name: string }>;
  warehouses: Array<{ id: string; name: string }>;
};

export type ActivityEntry = {
  id: string;
  createdAt: string;
  action: string;
  entityType: string;
  entityId: string | null;
  userId: string | null;
  userName: string | null;
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  hasChanges: boolean;
  beforeState: unknown;
  afterState: unknown;
};

export type BranchComparisonRow = {
  branchId: string;
  branchName: string;
  branchCode: string;
  transactionCount: number;
  salesTotal: string;
  returnsTotal: string;
  netSales: string;
  averageBasket: string;
  revenue: string;
  grossProfit: string;
  marginPercent: string;
  expenses: string;
  operatingProfit: string;
};

export type BranchComparison = {
  range: { startDate: string; endDate: string };
  rows: BranchComparisonRow[];
  totals: {
    transactionCount: number;
    salesTotal: string;
    returnsTotal: string;
    netSales: string;
    revenue: string;
    grossProfit: string;
    unassignedExpenses: string;
    expenses: string;
    operatingProfit: string;
  };
};

export type EmployeePerformanceRow = {
  userId: string | null;
  employeeId: string | null;
  employeeCode: string | null;
  name: string | null;
  roleName: string | null;
  transactionCount: number;
  salesTotal: string;
  discounts: string;
  returnsCount: number;
  returnsTotal: string;
  netSales: string;
  averageBasket: string;
  grossProfit: string;
  voidedCount: number;
};

export type EmployeePerformance = {
  range: { startDate: string; endDate: string };
  rows: EmployeePerformanceRow[];
  totals: { transactionCount: number; salesTotal: string; netSales: string; grossProfit: string };
};

// ---------------------------------------------------------------------
// Phase 8 — Integrations
// ---------------------------------------------------------------------

export type IntegrationProvider = "WAAFIPAY" | "SANDBOX_PAYMENTS" | "WHATSAPP_CLOUD" | "SMS_HTTP";

export type IntegrationAccountSummary = {
  id: string;
  kind: "PAYMENT" | "MESSAGING";
  provider: IntegrationProvider;
  name: string;
  config: Record<string, string>;
  /** Which secrets are set, never their values. */
  secretsSet: string[];
  status: "ACTIVE" | "DISABLED";
  /** For providers that call back (WhatsApp delivery receipts). */
  callbackUrl: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  createdAt: string;
};

export type PaymentRequestStatus = "PENDING" | "PROCESSING" | "SUCCEEDED" | "FAILED" | "UNKNOWN" | "CANCELLED";

export type PaymentRequestSummary = {
  id: string;
  reference: string;
  status: PaymentRequestStatus;
  amount: string;
  currency: string;
  method: string;
  payerPhone: string;
  provider: IntegrationProvider;
  /** DEBT pays a customer's debt; POS_SALE was paid at the till for a sale. */
  purpose: "DEBT" | "POS_SALE";
  debtId: string | null;
  invoiceNumber: string | null;
  customerId: string | null;
  customerName: string | null;
  /** For POS_SALE: the sale it paid, once the till checked out; null means paid but not yet in a sale. */
  saleId: string | null;
  saleNumber: string | null;
  attempts: number;
  nextAttemptAt: string;
  providerTransactionId: string | null;
  providerCode: string | null;
  lastError: string | null;
  paymentId: string | null;
  createdAt: string;
  completedAt: string | null;
};

export type WebhookEndpointSummary = {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  status: "ACTIVE" | "DISABLED";
  failureCount: number;
  disabledReason: string | null;
  createdAt: string;
  /** Only in the reply that creates the endpoint or rotates its secret. */
  secret?: string;
};

export type WebhookDeliverySummary = {
  id: string;
  endpointId: string;
  endpointUrl: string;
  eventId: string;
  eventType: string;
  status: "PENDING" | "SUCCEEDED" | "FAILED" | "DEAD";
  attempts: number;
  nextAttemptAt: string;
  responseStatus: number | null;
  responseBody: string | null;
  durationMs: number | null;
  lastError: string | null;
  deliveredAt: string | null;
  createdAt: string;
};

export type ApiKeySummary = {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  requestCount: number;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  createdByName: string | null;
  /** Only in the reply that creates the key. */
  key?: string;
};

export type IntegrationOverview = {
  paymentRequests: Record<PaymentRequestStatus, number>;
  webhookDeliveries: { succeeded: number; failed: number; dead: number; pending: number };
  apiRequests: number;
  since: string;
};

// ---------------------------------------------------------------------
// Phase 9 — AI and intelligence
// ---------------------------------------------------------------------

/** A short, translatable observation: `key` names the message, `params` fill it. */
export type InsightHighlight = {
  key: string;
  tone: "good" | "bad" | "neutral";
  params: Record<string, string | number>;
};

export type PeriodFigures = {
  start: string;
  end: string;
  revenue: string;
  returns: string;
  netRevenue: string;
  grossProfit: string;
  transactions: number;
  averageBasket: string;
};

export type ProductMover = {
  productId: string;
  name: string;
  current: string;
  previous: string;
  change: string;
  changePercent: string | null;
};

export type SalesInsights = {
  days: number;
  current: PeriodFigures;
  previous: PeriodFigures;
  changePercent: {
    netRevenue: string | null;
    grossProfit: string | null;
    transactions: string | null;
    averageBasket: string | null;
  };
  rising: ProductMover[];
  falling: ProductMover[];
  /** Net sales per weekday (Monday first) and per hour, in the current period. */
  byWeekday: string[];
  byHour: string[];
  highlights: InsightHighlight[];
};

export type ProductForecast = {
  productId: string;
  sku: string;
  name: string;
  history: number[];
  dailyAverage: number;
  total: number;
  daily: number[];
  confidence: "high" | "medium" | "low";
  activeDays: number;
};

export type ReorderRecommendation = {
  productId: string;
  sku: string;
  name: string;
  warehouseId: string;
  warehouseName: string;
  available: number;
  onOrder: number;
  dailyDemand: number;
  daysOfCover: number | null;
  reorderPoint: number;
  safetyStock: number;
  suggestedQuantity: number;
  risk: "OUT" | "HIGH" | "MEDIUM" | "OK";
  confidence: "high" | "medium" | "low";
  supplierId: string | null;
  supplierName: string | null;
  unitCost: string;
};

export type FindingSummary = {
  id: string;
  kind: string;
  severity: "LOW" | "MEDIUM" | "HIGH";
  day: string;
  branchId: string | null;
  branchName: string | null;
  subjectType: string;
  subjectId: string | null;
  metrics: Record<string, string | number | null>;
  status: "OPEN" | "DISMISSED" | "RESOLVED";
  note: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
};

export type AiProposalSummary = {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  status: "PROPOSED" | "CONFIRMED" | "REJECTED" | "EXPIRED" | "FAILED";
  resultRef: string | null;
  error: string | null;
  expiresAt: string;
};

export type AiMessageSummary = {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  toolCalls: Array<{ name: string; input: Record<string, unknown> }>;
  engine: string | null;
  proposal: AiProposalSummary | null;
  createdAt: string;
};

export type AiConversationSummary = { id: string; title: string; updatedAt: string; createdAt: string };

/* Overview (dashboard, module headlines, alerts) */

export type OverviewKpi = {
  key: string;
  value: string;
  /** Same figure for the equal-length period before; null when it has no meaning (stock on hand, counts now). */
  previous: string | null;
  format: "money" | "count" | "quantity";
  /** One point per day over the period, oldest first, for the card's trend line. */
  series?: number[];
};

export type OverviewModule = "products" | "inventory" | "sales" | "purchases" | "customers" | "employees" | "finance";

export type DashboardOverview = {
  days: number;
  firstDay: string;
  kpis: OverviewKpi[];
  dailySales: Array<{ day: string; sales: string; profit: string }>;
  salesByCategory: Array<{ name: string; amount: string }>;
  lowStock: Array<{
    productId: string;
    name: string;
    sku: string;
    quantity: string;
    threshold: string;
    imageUrl: string | null;
  }>;
  topSelling: Array<{ productId: string; name: string; quantity: string; revenue: string; imageUrl: string | null }>;
  recent: Array<{
    type: "sale" | "purchase" | "customer";
    id: string;
    title: string;
    amount: string | null;
    at: string;
  }>;
};

export type AlertsSummary = {
  total: number;
  items: Array<{
    key: "lowStock" | "overdueDebts" | "openFindings" | "uncertainPayments";
    count: number;
    href: string;
  }>;
};
