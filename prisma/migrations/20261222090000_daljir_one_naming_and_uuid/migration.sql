-- Daljir One, Phase 0: blueprint section 10.4 / 11.1 naming and keys.
--   * tables and columns become snake_case; business_id becomes tenant_id
--   * cuid text keys become native UUID keys
-- No row is deleted. Every key maps to md5(old key)::uuid, the same way in
-- the primary key and in every reference to it, so all relations survive.
-- Runs in one transaction. TAKE A BACKUP FIRST: there is no automatic way back.

-- 1. Values that embed an id inside plain text.
UPDATE "AutomationExecution" SET "idempotencyKey" = replace("idempotencyKey", "ruleId", md5("ruleId")::uuid::text);
UPDATE "AutomationExecution" SET "idempotencyKey" = replace("idempotencyKey", "debtId", md5("debtId")::uuid::text) WHERE "debtId" IS NOT NULL;
UPDATE "AutomationExecution" SET "idempotencyKey" = replace("idempotencyKey", "stockLevelId", md5("stockLevelId")::uuid::text) WHERE "stockLevelId" IS NOT NULL;
UPDATE "StockMovement" SET "referenceId" = md5("referenceId")::uuid::text WHERE "referenceId" ~ '^c[a-z0-9]{24}$';
UPDATE "AuditLog" SET "entityId" = md5("entityId")::uuid::text WHERE "entityId" ~ '^c[a-z0-9]{24}$';
UPDATE "Notification" SET "title" = replace("title", substring("title" from 'c[a-z0-9]{24}'), md5(substring("title" from 'c[a-z0-9]{24}'))::uuid::text) WHERE "title" LIKE 'Debt Reminder%' AND "title" ~ 'c[a-z0-9]{24}';

-- 2. Foreign keys come off while both sides change type.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
           WHERE contype = 'f' AND connamespace = current_schema()::regnamespace
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
  END LOOP;
END $$;

-- 3. Keys to UUID.
ALTER TABLE "User"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid;
ALTER TABLE "Session"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "userId" TYPE UUID USING md5("userId")::uuid;
ALTER TABLE "Business"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid;
ALTER TABLE "BusinessSettings"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid;
ALTER TABLE "Permission"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid;
ALTER TABLE "Role"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid;
ALTER TABLE "RolePermission"
  ALTER COLUMN "roleId" TYPE UUID USING md5("roleId")::uuid,
  ALTER COLUMN "permissionId" TYPE UUID USING md5("permissionId")::uuid;
ALTER TABLE "Membership"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "userId" TYPE UUID USING md5("userId")::uuid,
  ALTER COLUMN "roleId" TYPE UUID USING md5("roleId")::uuid;
ALTER TABLE "Invitation"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "roleId" TYPE UUID USING md5("roleId")::uuid,
  ALTER COLUMN "invitedById" TYPE UUID USING md5("invitedById")::uuid;
ALTER TABLE "Branch"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid;
ALTER TABLE "Warehouse"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "branchId" TYPE UUID USING md5("branchId")::uuid;
ALTER TABLE "AuditLog"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "userId" TYPE UUID USING md5("userId")::uuid;
ALTER TABLE "Unit"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid;
ALTER TABLE "Category"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "parentId" TYPE UUID USING md5("parentId")::uuid;
ALTER TABLE "Product"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "categoryId" TYPE UUID USING md5("categoryId")::uuid,
  ALTER COLUMN "unitId" TYPE UUID USING md5("unitId")::uuid;
ALTER TABLE "ProductVariant"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "productId" TYPE UUID USING md5("productId")::uuid;
ALTER TABLE "Batch"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "warehouseId" TYPE UUID USING md5("warehouseId")::uuid,
  ALTER COLUMN "productId" TYPE UUID USING md5("productId")::uuid,
  ALTER COLUMN "variantId" TYPE UUID USING md5("variantId")::uuid;
ALTER TABLE "StockLevel"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "warehouseId" TYPE UUID USING md5("warehouseId")::uuid,
  ALTER COLUMN "productId" TYPE UUID USING md5("productId")::uuid,
  ALTER COLUMN "variantId" TYPE UUID USING md5("variantId")::uuid;
ALTER TABLE "StockMovement"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "warehouseId" TYPE UUID USING md5("warehouseId")::uuid,
  ALTER COLUMN "productId" TYPE UUID USING md5("productId")::uuid,
  ALTER COLUMN "variantId" TYPE UUID USING md5("variantId")::uuid,
  ALTER COLUMN "batchId" TYPE UUID USING md5("batchId")::uuid,
  ALTER COLUMN "performedById" TYPE UUID USING md5("performedById")::uuid;
ALTER TABLE "StockAdjustment"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "warehouseId" TYPE UUID USING md5("warehouseId")::uuid,
  ALTER COLUMN "createdById" TYPE UUID USING md5("createdById")::uuid;
ALTER TABLE "StockAdjustmentItem"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "adjustmentId" TYPE UUID USING md5("adjustmentId")::uuid,
  ALTER COLUMN "productId" TYPE UUID USING md5("productId")::uuid,
  ALTER COLUMN "variantId" TYPE UUID USING md5("variantId")::uuid,
  ALTER COLUMN "movementId" TYPE UUID USING md5("movementId")::uuid;
ALTER TABLE "StockTransfer"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "fromWarehouseId" TYPE UUID USING md5("fromWarehouseId")::uuid,
  ALTER COLUMN "toWarehouseId" TYPE UUID USING md5("toWarehouseId")::uuid,
  ALTER COLUMN "requestedById" TYPE UUID USING md5("requestedById")::uuid;
ALTER TABLE "StockTransferItem"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "transferId" TYPE UUID USING md5("transferId")::uuid,
  ALTER COLUMN "productId" TYPE UUID USING md5("productId")::uuid,
  ALTER COLUMN "variantId" TYPE UUID USING md5("variantId")::uuid,
  ALTER COLUMN "outboundMovementId" TYPE UUID USING md5("outboundMovementId")::uuid,
  ALTER COLUMN "inboundMovementId" TYPE UUID USING md5("inboundMovementId")::uuid;
ALTER TABLE "Customer"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid;
ALTER TABLE "CustomerAddress"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "customerId" TYPE UUID USING md5("customerId")::uuid;
ALTER TABLE "CustomerNote"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "customerId" TYPE UUID USING md5("customerId")::uuid,
  ALTER COLUMN "authorId" TYPE UUID USING md5("authorId")::uuid;
ALTER TABLE "CustomerDebt"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "customerId" TYPE UUID USING md5("customerId")::uuid,
  ALTER COLUMN "invoiceId" TYPE UUID USING md5("invoiceId")::uuid;
ALTER TABLE "DebtPayment"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "debtId" TYPE UUID USING md5("debtId")::uuid,
  ALTER COLUMN "collectedById" TYPE UUID USING md5("collectedById")::uuid;
ALTER TABLE "Sale"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "branchId" TYPE UUID USING md5("branchId")::uuid,
  ALTER COLUMN "warehouseId" TYPE UUID USING md5("warehouseId")::uuid,
  ALTER COLUMN "customerId" TYPE UUID USING md5("customerId")::uuid,
  ALTER COLUMN "cashierId" TYPE UUID USING md5("cashierId")::uuid;
ALTER TABLE "SaleItem"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "saleId" TYPE UUID USING md5("saleId")::uuid,
  ALTER COLUMN "productId" TYPE UUID USING md5("productId")::uuid,
  ALTER COLUMN "variantId" TYPE UUID USING md5("variantId")::uuid,
  ALTER COLUMN "movementId" TYPE UUID USING md5("movementId")::uuid;
ALTER TABLE "Invoice"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "saleId" TYPE UUID USING md5("saleId")::uuid,
  ALTER COLUMN "customerId" TYPE UUID USING md5("customerId")::uuid;
ALTER TABLE "Payment"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "invoiceId" TYPE UUID USING md5("invoiceId")::uuid,
  ALTER COLUMN "customerId" TYPE UUID USING md5("customerId")::uuid,
  ALTER COLUMN "receivedById" TYPE UUID USING md5("receivedById")::uuid;
ALTER TABLE "PaymentAllocation"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "paymentId" TYPE UUID USING md5("paymentId")::uuid,
  ALTER COLUMN "invoiceId" TYPE UUID USING md5("invoiceId")::uuid,
  ALTER COLUMN "debtId" TYPE UUID USING md5("debtId")::uuid;
ALTER TABLE "SalesReturn"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "saleId" TYPE UUID USING md5("saleId")::uuid,
  ALTER COLUMN "customerId" TYPE UUID USING md5("customerId")::uuid,
  ALTER COLUMN "processedById" TYPE UUID USING md5("processedById")::uuid;
ALTER TABLE "SalesReturnItem"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "returnId" TYPE UUID USING md5("returnId")::uuid,
  ALTER COLUMN "saleItemId" TYPE UUID USING md5("saleItemId")::uuid,
  ALTER COLUMN "productId" TYPE UUID USING md5("productId")::uuid,
  ALTER COLUMN "variantId" TYPE UUID USING md5("variantId")::uuid,
  ALTER COLUMN "movementId" TYPE UUID USING md5("movementId")::uuid;
ALTER TABLE "Supplier"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid;
ALTER TABLE "PurchaseOrder"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "supplierId" TYPE UUID USING md5("supplierId")::uuid,
  ALTER COLUMN "warehouseId" TYPE UUID USING md5("warehouseId")::uuid,
  ALTER COLUMN "orderedById" TYPE UUID USING md5("orderedById")::uuid;
ALTER TABLE "PurchaseOrderItem"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "orderId" TYPE UUID USING md5("orderId")::uuid,
  ALTER COLUMN "productId" TYPE UUID USING md5("productId")::uuid,
  ALTER COLUMN "variantId" TYPE UUID USING md5("variantId")::uuid;
ALTER TABLE "Purchase"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "purchaseOrderId" TYPE UUID USING md5("purchaseOrderId")::uuid,
  ALTER COLUMN "supplierId" TYPE UUID USING md5("supplierId")::uuid,
  ALTER COLUMN "warehouseId" TYPE UUID USING md5("warehouseId")::uuid,
  ALTER COLUMN "receivedById" TYPE UUID USING md5("receivedById")::uuid;
ALTER TABLE "PurchaseItem"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "purchaseId" TYPE UUID USING md5("purchaseId")::uuid,
  ALTER COLUMN "productId" TYPE UUID USING md5("productId")::uuid,
  ALTER COLUMN "variantId" TYPE UUID USING md5("variantId")::uuid,
  ALTER COLUMN "movementId" TYPE UUID USING md5("movementId")::uuid;
ALTER TABLE "SupplierPayment"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "supplierId" TYPE UUID USING md5("supplierId")::uuid,
  ALTER COLUMN "purchaseId" TYPE UUID USING md5("purchaseId")::uuid,
  ALTER COLUMN "paidById" TYPE UUID USING md5("paidById")::uuid;
ALTER TABLE "PurchaseReturn"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "purchaseId" TYPE UUID USING md5("purchaseId")::uuid,
  ALTER COLUMN "supplierId" TYPE UUID USING md5("supplierId")::uuid,
  ALTER COLUMN "processedById" TYPE UUID USING md5("processedById")::uuid;
ALTER TABLE "PurchaseReturnItem"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "returnId" TYPE UUID USING md5("returnId")::uuid,
  ALTER COLUMN "purchaseItemId" TYPE UUID USING md5("purchaseItemId")::uuid,
  ALTER COLUMN "productId" TYPE UUID USING md5("productId")::uuid,
  ALTER COLUMN "variantId" TYPE UUID USING md5("variantId")::uuid,
  ALTER COLUMN "movementId" TYPE UUID USING md5("movementId")::uuid;
ALTER TABLE "ExpenseCategory"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid;
ALTER TABLE "Expense"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "categoryId" TYPE UUID USING md5("categoryId")::uuid,
  ALTER COLUMN "branchId" TYPE UUID USING md5("branchId")::uuid,
  ALTER COLUMN "paidById" TYPE UUID USING md5("paidById")::uuid;
ALTER TABLE "AutomationRule"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid;
ALTER TABLE "AutomationTrigger"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "ruleId" TYPE UUID USING md5("ruleId")::uuid;
ALTER TABLE "AutomationAction"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "ruleId" TYPE UUID USING md5("ruleId")::uuid,
  ALTER COLUMN "templateId" TYPE UUID USING md5("templateId")::uuid;
ALTER TABLE "AutomationExecution"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "ruleId" TYPE UUID USING md5("ruleId")::uuid,
  ALTER COLUMN "triggerId" TYPE UUID USING md5("triggerId")::uuid,
  ALTER COLUMN "debtId" TYPE UUID USING md5("debtId")::uuid,
  ALTER COLUMN "stockLevelId" TYPE UUID USING md5("stockLevelId")::uuid;
ALTER TABLE "ScheduledJob"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid;
ALTER TABLE "NotificationTemplate"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid;
ALTER TABLE "Notification"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "customerId" TYPE UUID USING md5("customerId")::uuid,
  ALTER COLUMN "templateId" TYPE UUID USING md5("templateId")::uuid,
  ALTER COLUMN "executionId" TYPE UUID USING md5("executionId")::uuid;
ALTER TABLE "NotificationLog"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "notificationId" TYPE UUID USING md5("notificationId")::uuid;
ALTER TABLE "WhatsAppMessage"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "notificationId" TYPE UUID USING md5("notificationId")::uuid;
ALTER TABLE "SMSMessage"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "notificationId" TYPE UUID USING md5("notificationId")::uuid;
ALTER TABLE "EmailMessage"
  ALTER COLUMN "id" TYPE UUID USING md5("id")::uuid,
  ALTER COLUMN "businessId" TYPE UUID USING md5("businessId")::uuid,
  ALTER COLUMN "notificationId" TYPE UUID USING md5("notificationId")::uuid;

-- 4. Columns.
ALTER TABLE "User" RENAME COLUMN "passwordHash" TO "password_hash";
ALTER TABLE "User" RENAME COLUMN "fullName" TO "full_name";
ALTER TABLE "User" RENAME COLUMN "platformRole" TO "platform_role";
ALTER TABLE "User" RENAME COLUMN "emailVerifiedAt" TO "email_verified_at";
ALTER TABLE "User" RENAME COLUMN "lastLoginAt" TO "last_login_at";
ALTER TABLE "User" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "User" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "Session" RENAME COLUMN "userId" TO "user_id";
ALTER TABLE "Session" RENAME COLUMN "refreshTokenHash" TO "refresh_token_hash";
ALTER TABLE "Session" RENAME COLUMN "userAgent" TO "user_agent";
ALTER TABLE "Session" RENAME COLUMN "ipAddress" TO "ip_address";
ALTER TABLE "Session" RENAME COLUMN "expiresAt" TO "expires_at";
ALTER TABLE "Session" RENAME COLUMN "revokedAt" TO "revoked_at";
ALTER TABLE "Session" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Business" RENAME COLUMN "suspendedAt" TO "suspended_at";
ALTER TABLE "Business" RENAME COLUMN "suspendedReason" TO "suspended_reason";
ALTER TABLE "Business" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Business" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "BusinessSettings" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "BusinessSettings" RENAME COLUMN "lowStockAlerts" TO "low_stock_alerts";
ALTER TABLE "BusinessSettings" RENAME COLUMN "quietHoursStart" TO "quiet_hours_start";
ALTER TABLE "BusinessSettings" RENAME COLUMN "quietHoursEnd" TO "quiet_hours_end";
ALTER TABLE "BusinessSettings" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "BusinessSettings" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "Permission" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Role" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Role" RENAME COLUMN "isSystem" TO "is_system";
ALTER TABLE "Role" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Role" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "RolePermission" RENAME COLUMN "roleId" TO "role_id";
ALTER TABLE "RolePermission" RENAME COLUMN "permissionId" TO "permission_id";
ALTER TABLE "Membership" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Membership" RENAME COLUMN "userId" TO "user_id";
ALTER TABLE "Membership" RENAME COLUMN "roleId" TO "role_id";
ALTER TABLE "Membership" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Membership" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "Invitation" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Invitation" RENAME COLUMN "roleId" TO "role_id";
ALTER TABLE "Invitation" RENAME COLUMN "tokenHash" TO "token_hash";
ALTER TABLE "Invitation" RENAME COLUMN "invitedById" TO "invited_by_id";
ALTER TABLE "Invitation" RENAME COLUMN "expiresAt" TO "expires_at";
ALTER TABLE "Invitation" RENAME COLUMN "acceptedAt" TO "accepted_at";
ALTER TABLE "Invitation" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Branch" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Branch" RENAME COLUMN "isDefault" TO "is_default";
ALTER TABLE "Branch" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Branch" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "Warehouse" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Warehouse" RENAME COLUMN "branchId" TO "branch_id";
ALTER TABLE "Warehouse" RENAME COLUMN "isDefault" TO "is_default";
ALTER TABLE "Warehouse" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Warehouse" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "AuditLog" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "AuditLog" RENAME COLUMN "userId" TO "user_id";
ALTER TABLE "AuditLog" RENAME COLUMN "entityType" TO "entity_type";
ALTER TABLE "AuditLog" RENAME COLUMN "entityId" TO "entity_id";
ALTER TABLE "AuditLog" RENAME COLUMN "ipAddress" TO "ip_address";
ALTER TABLE "AuditLog" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Unit" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Unit" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Unit" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "Category" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Category" RENAME COLUMN "parentId" TO "parent_id";
ALTER TABLE "Category" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Category" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "Product" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Product" RENAME COLUMN "categoryId" TO "category_id";
ALTER TABLE "Product" RENAME COLUMN "unitId" TO "unit_id";
ALTER TABLE "Product" RENAME COLUMN "costPrice" TO "cost_price";
ALTER TABLE "Product" RENAME COLUMN "sellingPrice" TO "selling_price";
ALTER TABLE "Product" RENAME COLUMN "taxRate" TO "tax_rate";
ALTER TABLE "Product" RENAME COLUMN "trackStock" TO "track_stock";
ALTER TABLE "Product" RENAME COLUMN "hasVariants" TO "has_variants";
ALTER TABLE "Product" RENAME COLUMN "lowStockThreshold" TO "low_stock_threshold";
ALTER TABLE "Product" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Product" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "ProductVariant" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "ProductVariant" RENAME COLUMN "productId" TO "product_id";
ALTER TABLE "ProductVariant" RENAME COLUMN "costPrice" TO "cost_price";
ALTER TABLE "ProductVariant" RENAME COLUMN "sellingPrice" TO "selling_price";
ALTER TABLE "ProductVariant" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "ProductVariant" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "Batch" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Batch" RENAME COLUMN "warehouseId" TO "warehouse_id";
ALTER TABLE "Batch" RENAME COLUMN "productId" TO "product_id";
ALTER TABLE "Batch" RENAME COLUMN "variantId" TO "variant_id";
ALTER TABLE "Batch" RENAME COLUMN "batchNumber" TO "batch_number";
ALTER TABLE "Batch" RENAME COLUMN "expiryDate" TO "expiry_date";
ALTER TABLE "Batch" RENAME COLUMN "costPrice" TO "cost_price";
ALTER TABLE "Batch" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Batch" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "StockLevel" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "StockLevel" RENAME COLUMN "warehouseId" TO "warehouse_id";
ALTER TABLE "StockLevel" RENAME COLUMN "productId" TO "product_id";
ALTER TABLE "StockLevel" RENAME COLUMN "variantId" TO "variant_id";
ALTER TABLE "StockLevel" RENAME COLUMN "reservedQuantity" TO "reserved_quantity";
ALTER TABLE "StockLevel" RENAME COLUMN "reorderLevel" TO "reorder_level";
ALTER TABLE "StockLevel" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "StockLevel" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "StockMovement" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "StockMovement" RENAME COLUMN "warehouseId" TO "warehouse_id";
ALTER TABLE "StockMovement" RENAME COLUMN "productId" TO "product_id";
ALTER TABLE "StockMovement" RENAME COLUMN "variantId" TO "variant_id";
ALTER TABLE "StockMovement" RENAME COLUMN "batchId" TO "batch_id";
ALTER TABLE "StockMovement" RENAME COLUMN "unitCost" TO "unit_cost";
ALTER TABLE "StockMovement" RENAME COLUMN "referenceType" TO "reference_type";
ALTER TABLE "StockMovement" RENAME COLUMN "referenceId" TO "reference_id";
ALTER TABLE "StockMovement" RENAME COLUMN "performedById" TO "performed_by_id";
ALTER TABLE "StockMovement" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "StockAdjustment" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "StockAdjustment" RENAME COLUMN "warehouseId" TO "warehouse_id";
ALTER TABLE "StockAdjustment" RENAME COLUMN "createdById" TO "created_by_id";
ALTER TABLE "StockAdjustment" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "StockAdjustment" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "StockAdjustmentItem" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "StockAdjustmentItem" RENAME COLUMN "adjustmentId" TO "adjustment_id";
ALTER TABLE "StockAdjustmentItem" RENAME COLUMN "productId" TO "product_id";
ALTER TABLE "StockAdjustmentItem" RENAME COLUMN "variantId" TO "variant_id";
ALTER TABLE "StockAdjustmentItem" RENAME COLUMN "quantityDelta" TO "quantity_delta";
ALTER TABLE "StockAdjustmentItem" RENAME COLUMN "unitCost" TO "unit_cost";
ALTER TABLE "StockAdjustmentItem" RENAME COLUMN "movementId" TO "movement_id";
ALTER TABLE "StockAdjustmentItem" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "StockTransfer" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "StockTransfer" RENAME COLUMN "fromWarehouseId" TO "from_warehouse_id";
ALTER TABLE "StockTransfer" RENAME COLUMN "toWarehouseId" TO "to_warehouse_id";
ALTER TABLE "StockTransfer" RENAME COLUMN "requestedById" TO "requested_by_id";
ALTER TABLE "StockTransfer" RENAME COLUMN "completedAt" TO "completed_at";
ALTER TABLE "StockTransfer" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "StockTransfer" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "StockTransferItem" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "StockTransferItem" RENAME COLUMN "transferId" TO "transfer_id";
ALTER TABLE "StockTransferItem" RENAME COLUMN "productId" TO "product_id";
ALTER TABLE "StockTransferItem" RENAME COLUMN "variantId" TO "variant_id";
ALTER TABLE "StockTransferItem" RENAME COLUMN "outboundMovementId" TO "outbound_movement_id";
ALTER TABLE "StockTransferItem" RENAME COLUMN "inboundMovementId" TO "inbound_movement_id";
ALTER TABLE "StockTransferItem" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Customer" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Customer" RENAME COLUMN "fullName" TO "full_name";
ALTER TABLE "Customer" RENAME COLUMN "creditLimit" TO "credit_limit";
ALTER TABLE "Customer" RENAME COLUMN "currentBalance" TO "current_balance";
ALTER TABLE "Customer" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Customer" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "CustomerAddress" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "CustomerAddress" RENAME COLUMN "customerId" TO "customer_id";
ALTER TABLE "CustomerAddress" RENAME COLUMN "isDefault" TO "is_default";
ALTER TABLE "CustomerAddress" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "CustomerAddress" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "CustomerNote" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "CustomerNote" RENAME COLUMN "customerId" TO "customer_id";
ALTER TABLE "CustomerNote" RENAME COLUMN "authorId" TO "author_id";
ALTER TABLE "CustomerNote" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "CustomerDebt" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "CustomerDebt" RENAME COLUMN "customerId" TO "customer_id";
ALTER TABLE "CustomerDebt" RENAME COLUMN "invoiceId" TO "invoice_id";
ALTER TABLE "CustomerDebt" RENAME COLUMN "principalAmount" TO "principal_amount";
ALTER TABLE "CustomerDebt" RENAME COLUMN "amountPaid" TO "amount_paid";
ALTER TABLE "CustomerDebt" RENAME COLUMN "outstandingAmount" TO "outstanding_amount";
ALTER TABLE "CustomerDebt" RENAME COLUMN "dueDate" TO "due_date";
ALTER TABLE "CustomerDebt" RENAME COLUMN "remindersSent" TO "reminders_sent";
ALTER TABLE "CustomerDebt" RENAME COLUMN "lastReminderAt" TO "last_reminder_at";
ALTER TABLE "CustomerDebt" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "CustomerDebt" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "DebtPayment" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "DebtPayment" RENAME COLUMN "debtId" TO "debt_id";
ALTER TABLE "DebtPayment" RENAME COLUMN "collectedById" TO "collected_by_id";
ALTER TABLE "DebtPayment" RENAME COLUMN "paidAt" TO "paid_at";
ALTER TABLE "DebtPayment" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "DebtPayment" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "Sale" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Sale" RENAME COLUMN "branchId" TO "branch_id";
ALTER TABLE "Sale" RENAME COLUMN "warehouseId" TO "warehouse_id";
ALTER TABLE "Sale" RENAME COLUMN "customerId" TO "customer_id";
ALTER TABLE "Sale" RENAME COLUMN "cashierId" TO "cashier_id";
ALTER TABLE "Sale" RENAME COLUMN "saleNumber" TO "sale_number";
ALTER TABLE "Sale" RENAME COLUMN "discountAmount" TO "discount_amount";
ALTER TABLE "Sale" RENAME COLUMN "taxAmount" TO "tax_amount";
ALTER TABLE "Sale" RENAME COLUMN "totalAmount" TO "total_amount";
ALTER TABLE "Sale" RENAME COLUMN "soldAt" TO "sold_at";
ALTER TABLE "Sale" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Sale" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "SaleItem" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "SaleItem" RENAME COLUMN "saleId" TO "sale_id";
ALTER TABLE "SaleItem" RENAME COLUMN "productId" TO "product_id";
ALTER TABLE "SaleItem" RENAME COLUMN "variantId" TO "variant_id";
ALTER TABLE "SaleItem" RENAME COLUMN "unitPrice" TO "unit_price";
ALTER TABLE "SaleItem" RENAME COLUMN "discountAmount" TO "discount_amount";
ALTER TABLE "SaleItem" RENAME COLUMN "taxAmount" TO "tax_amount";
ALTER TABLE "SaleItem" RENAME COLUMN "totalAmount" TO "total_amount";
ALTER TABLE "SaleItem" RENAME COLUMN "costPriceSnapshot" TO "cost_price_snapshot";
ALTER TABLE "SaleItem" RENAME COLUMN "movementId" TO "movement_id";
ALTER TABLE "SaleItem" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Invoice" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Invoice" RENAME COLUMN "saleId" TO "sale_id";
ALTER TABLE "Invoice" RENAME COLUMN "customerId" TO "customer_id";
ALTER TABLE "Invoice" RENAME COLUMN "invoiceNumber" TO "invoice_number";
ALTER TABLE "Invoice" RENAME COLUMN "discountAmount" TO "discount_amount";
ALTER TABLE "Invoice" RENAME COLUMN "taxAmount" TO "tax_amount";
ALTER TABLE "Invoice" RENAME COLUMN "totalAmount" TO "total_amount";
ALTER TABLE "Invoice" RENAME COLUMN "amountPaid" TO "amount_paid";
ALTER TABLE "Invoice" RENAME COLUMN "amountDue" TO "amount_due";
ALTER TABLE "Invoice" RENAME COLUMN "dueDate" TO "due_date";
ALTER TABLE "Invoice" RENAME COLUMN "issuedAt" TO "issued_at";
ALTER TABLE "Invoice" RENAME COLUMN "paidAt" TO "paid_at";
ALTER TABLE "Invoice" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Invoice" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "Payment" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Payment" RENAME COLUMN "invoiceId" TO "invoice_id";
ALTER TABLE "Payment" RENAME COLUMN "customerId" TO "customer_id";
ALTER TABLE "Payment" RENAME COLUMN "receivedById" TO "received_by_id";
ALTER TABLE "Payment" RENAME COLUMN "paidAt" TO "paid_at";
ALTER TABLE "Payment" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Payment" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "PaymentAllocation" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "PaymentAllocation" RENAME COLUMN "paymentId" TO "payment_id";
ALTER TABLE "PaymentAllocation" RENAME COLUMN "invoiceId" TO "invoice_id";
ALTER TABLE "PaymentAllocation" RENAME COLUMN "debtId" TO "debt_id";
ALTER TABLE "PaymentAllocation" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "SalesReturn" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "SalesReturn" RENAME COLUMN "saleId" TO "sale_id";
ALTER TABLE "SalesReturn" RENAME COLUMN "customerId" TO "customer_id";
ALTER TABLE "SalesReturn" RENAME COLUMN "returnNumber" TO "return_number";
ALTER TABLE "SalesReturn" RENAME COLUMN "totalAmount" TO "total_amount";
ALTER TABLE "SalesReturn" RENAME COLUMN "processedById" TO "processed_by_id";
ALTER TABLE "SalesReturn" RENAME COLUMN "returnedAt" TO "returned_at";
ALTER TABLE "SalesReturn" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "SalesReturn" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "SalesReturnItem" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "SalesReturnItem" RENAME COLUMN "returnId" TO "return_id";
ALTER TABLE "SalesReturnItem" RENAME COLUMN "saleItemId" TO "sale_item_id";
ALTER TABLE "SalesReturnItem" RENAME COLUMN "productId" TO "product_id";
ALTER TABLE "SalesReturnItem" RENAME COLUMN "variantId" TO "variant_id";
ALTER TABLE "SalesReturnItem" RENAME COLUMN "unitPrice" TO "unit_price";
ALTER TABLE "SalesReturnItem" RENAME COLUMN "totalAmount" TO "total_amount";
ALTER TABLE "SalesReturnItem" RENAME COLUMN "movementId" TO "movement_id";
ALTER TABLE "SalesReturnItem" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Supplier" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Supplier" RENAME COLUMN "contactPerson" TO "contact_person";
ALTER TABLE "Supplier" RENAME COLUMN "currentBalance" TO "current_balance";
ALTER TABLE "Supplier" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Supplier" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "PurchaseOrder" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "PurchaseOrder" RENAME COLUMN "supplierId" TO "supplier_id";
ALTER TABLE "PurchaseOrder" RENAME COLUMN "warehouseId" TO "warehouse_id";
ALTER TABLE "PurchaseOrder" RENAME COLUMN "orderNumber" TO "order_number";
ALTER TABLE "PurchaseOrder" RENAME COLUMN "taxAmount" TO "tax_amount";
ALTER TABLE "PurchaseOrder" RENAME COLUMN "totalAmount" TO "total_amount";
ALTER TABLE "PurchaseOrder" RENAME COLUMN "expectedAt" TO "expected_at";
ALTER TABLE "PurchaseOrder" RENAME COLUMN "orderedById" TO "ordered_by_id";
ALTER TABLE "PurchaseOrder" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "PurchaseOrder" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "PurchaseOrderItem" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "PurchaseOrderItem" RENAME COLUMN "orderId" TO "order_id";
ALTER TABLE "PurchaseOrderItem" RENAME COLUMN "productId" TO "product_id";
ALTER TABLE "PurchaseOrderItem" RENAME COLUMN "variantId" TO "variant_id";
ALTER TABLE "PurchaseOrderItem" RENAME COLUMN "unitCost" TO "unit_cost";
ALTER TABLE "PurchaseOrderItem" RENAME COLUMN "totalCost" TO "total_cost";
ALTER TABLE "PurchaseOrderItem" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Purchase" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Purchase" RENAME COLUMN "purchaseOrderId" TO "purchase_order_id";
ALTER TABLE "Purchase" RENAME COLUMN "supplierId" TO "supplier_id";
ALTER TABLE "Purchase" RENAME COLUMN "warehouseId" TO "warehouse_id";
ALTER TABLE "Purchase" RENAME COLUMN "purchaseNumber" TO "purchase_number";
ALTER TABLE "Purchase" RENAME COLUMN "taxAmount" TO "tax_amount";
ALTER TABLE "Purchase" RENAME COLUMN "totalAmount" TO "total_amount";
ALTER TABLE "Purchase" RENAME COLUMN "amountPaid" TO "amount_paid";
ALTER TABLE "Purchase" RENAME COLUMN "amountDue" TO "amount_due";
ALTER TABLE "Purchase" RENAME COLUMN "receivedById" TO "received_by_id";
ALTER TABLE "Purchase" RENAME COLUMN "receivedAt" TO "received_at";
ALTER TABLE "Purchase" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Purchase" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "PurchaseItem" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "PurchaseItem" RENAME COLUMN "purchaseId" TO "purchase_id";
ALTER TABLE "PurchaseItem" RENAME COLUMN "productId" TO "product_id";
ALTER TABLE "PurchaseItem" RENAME COLUMN "variantId" TO "variant_id";
ALTER TABLE "PurchaseItem" RENAME COLUMN "unitCost" TO "unit_cost";
ALTER TABLE "PurchaseItem" RENAME COLUMN "totalCost" TO "total_cost";
ALTER TABLE "PurchaseItem" RENAME COLUMN "movementId" TO "movement_id";
ALTER TABLE "PurchaseItem" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "SupplierPayment" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "SupplierPayment" RENAME COLUMN "supplierId" TO "supplier_id";
ALTER TABLE "SupplierPayment" RENAME COLUMN "purchaseId" TO "purchase_id";
ALTER TABLE "SupplierPayment" RENAME COLUMN "paidById" TO "paid_by_id";
ALTER TABLE "SupplierPayment" RENAME COLUMN "paidAt" TO "paid_at";
ALTER TABLE "SupplierPayment" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "SupplierPayment" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "PurchaseReturn" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "PurchaseReturn" RENAME COLUMN "purchaseId" TO "purchase_id";
ALTER TABLE "PurchaseReturn" RENAME COLUMN "supplierId" TO "supplier_id";
ALTER TABLE "PurchaseReturn" RENAME COLUMN "returnNumber" TO "return_number";
ALTER TABLE "PurchaseReturn" RENAME COLUMN "totalAmount" TO "total_amount";
ALTER TABLE "PurchaseReturn" RENAME COLUMN "processedById" TO "processed_by_id";
ALTER TABLE "PurchaseReturn" RENAME COLUMN "returnedAt" TO "returned_at";
ALTER TABLE "PurchaseReturn" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "PurchaseReturn" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "PurchaseReturnItem" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "PurchaseReturnItem" RENAME COLUMN "returnId" TO "return_id";
ALTER TABLE "PurchaseReturnItem" RENAME COLUMN "purchaseItemId" TO "purchase_item_id";
ALTER TABLE "PurchaseReturnItem" RENAME COLUMN "productId" TO "product_id";
ALTER TABLE "PurchaseReturnItem" RENAME COLUMN "variantId" TO "variant_id";
ALTER TABLE "PurchaseReturnItem" RENAME COLUMN "unitCost" TO "unit_cost";
ALTER TABLE "PurchaseReturnItem" RENAME COLUMN "totalAmount" TO "total_amount";
ALTER TABLE "PurchaseReturnItem" RENAME COLUMN "movementId" TO "movement_id";
ALTER TABLE "PurchaseReturnItem" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "ExpenseCategory" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "ExpenseCategory" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "ExpenseCategory" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "Expense" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Expense" RENAME COLUMN "categoryId" TO "category_id";
ALTER TABLE "Expense" RENAME COLUMN "branchId" TO "branch_id";
ALTER TABLE "Expense" RENAME COLUMN "paidById" TO "paid_by_id";
ALTER TABLE "Expense" RENAME COLUMN "expenseDate" TO "expense_date";
ALTER TABLE "Expense" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Expense" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "AutomationRule" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "AutomationRule" RENAME COLUMN "isActive" TO "is_active";
ALTER TABLE "AutomationRule" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "AutomationRule" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "AutomationTrigger" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "AutomationTrigger" RENAME COLUMN "ruleId" TO "rule_id";
ALTER TABLE "AutomationTrigger" RENAME COLUMN "offsetDays" TO "offset_days";
ALTER TABLE "AutomationTrigger" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "AutomationAction" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "AutomationAction" RENAME COLUMN "ruleId" TO "rule_id";
ALTER TABLE "AutomationAction" RENAME COLUMN "templateId" TO "template_id";
ALTER TABLE "AutomationAction" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "AutomationExecution" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "AutomationExecution" RENAME COLUMN "ruleId" TO "rule_id";
ALTER TABLE "AutomationExecution" RENAME COLUMN "triggerId" TO "trigger_id";
ALTER TABLE "AutomationExecution" RENAME COLUMN "debtId" TO "debt_id";
ALTER TABLE "AutomationExecution" RENAME COLUMN "stockLevelId" TO "stock_level_id";
ALTER TABLE "AutomationExecution" RENAME COLUMN "idempotencyKey" TO "idempotency_key";
ALTER TABLE "AutomationExecution" RENAME COLUMN "executedAt" TO "executed_at";
ALTER TABLE "AutomationExecution" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "AutomationExecution" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "ScheduledJob" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "ScheduledJob" RENAME COLUMN "runAt" TO "run_at";
ALTER TABLE "ScheduledJob" RENAME COLUMN "maxAttempts" TO "max_attempts";
ALTER TABLE "ScheduledJob" RENAME COLUMN "lastError" TO "last_error";
ALTER TABLE "ScheduledJob" RENAME COLUMN "idempotencyKey" TO "idempotency_key";
ALTER TABLE "ScheduledJob" RENAME COLUMN "completedAt" TO "completed_at";
ALTER TABLE "ScheduledJob" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "ScheduledJob" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "NotificationTemplate" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "NotificationTemplate" RENAME COLUMN "isActive" TO "is_active";
ALTER TABLE "NotificationTemplate" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "NotificationTemplate" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "Notification" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "Notification" RENAME COLUMN "customerId" TO "customer_id";
ALTER TABLE "Notification" RENAME COLUMN "userId" TO "user_id";
ALTER TABLE "Notification" RENAME COLUMN "templateId" TO "template_id";
ALTER TABLE "Notification" RENAME COLUMN "executionId" TO "execution_id";
ALTER TABLE "Notification" RENAME COLUMN "readAt" TO "read_at";
ALTER TABLE "Notification" RENAME COLUMN "sentAt" TO "sent_at";
ALTER TABLE "Notification" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "Notification" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "NotificationLog" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "NotificationLog" RENAME COLUMN "notificationId" TO "notification_id";
ALTER TABLE "NotificationLog" RENAME COLUMN "providerMessageId" TO "provider_message_id";
ALTER TABLE "NotificationLog" RENAME COLUMN "errorMessage" TO "error_message";
ALTER TABLE "NotificationLog" RENAME COLUMN "deliveredAt" TO "delivered_at";
ALTER TABLE "NotificationLog" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "NotificationLog" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "WhatsAppMessage" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "WhatsAppMessage" RENAME COLUMN "notificationId" TO "notification_id";
ALTER TABLE "WhatsAppMessage" RENAME COLUMN "toPhone" TO "to_phone";
ALTER TABLE "WhatsAppMessage" RENAME COLUMN "templateName" TO "template_name";
ALTER TABLE "WhatsAppMessage" RENAME COLUMN "providerMessageId" TO "provider_message_id";
ALTER TABLE "WhatsAppMessage" RENAME COLUMN "errorMessage" TO "error_message";
ALTER TABLE "WhatsAppMessage" RENAME COLUMN "sentAt" TO "sent_at";
ALTER TABLE "WhatsAppMessage" RENAME COLUMN "deliveredAt" TO "delivered_at";
ALTER TABLE "WhatsAppMessage" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "WhatsAppMessage" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "SMSMessage" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "SMSMessage" RENAME COLUMN "notificationId" TO "notification_id";
ALTER TABLE "SMSMessage" RENAME COLUMN "toPhone" TO "to_phone";
ALTER TABLE "SMSMessage" RENAME COLUMN "providerMessageId" TO "provider_message_id";
ALTER TABLE "SMSMessage" RENAME COLUMN "errorMessage" TO "error_message";
ALTER TABLE "SMSMessage" RENAME COLUMN "sentAt" TO "sent_at";
ALTER TABLE "SMSMessage" RENAME COLUMN "deliveredAt" TO "delivered_at";
ALTER TABLE "SMSMessage" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "SMSMessage" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "EmailMessage" RENAME COLUMN "businessId" TO "tenant_id";
ALTER TABLE "EmailMessage" RENAME COLUMN "notificationId" TO "notification_id";
ALTER TABLE "EmailMessage" RENAME COLUMN "toEmail" TO "to_email";
ALTER TABLE "EmailMessage" RENAME COLUMN "providerMessageId" TO "provider_message_id";
ALTER TABLE "EmailMessage" RENAME COLUMN "errorMessage" TO "error_message";
ALTER TABLE "EmailMessage" RENAME COLUMN "sentAt" TO "sent_at";
ALTER TABLE "EmailMessage" RENAME COLUMN "deliveredAt" TO "delivered_at";
ALTER TABLE "EmailMessage" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "EmailMessage" RENAME COLUMN "updatedAt" TO "updated_at";

-- 5. Tables and primary keys.
ALTER TABLE "User" RENAME TO "users";
ALTER INDEX "User_pkey" RENAME TO "users_pkey";
ALTER TABLE "Session" RENAME TO "auth_sessions";
ALTER INDEX "Session_pkey" RENAME TO "auth_sessions_pkey";
ALTER TABLE "Business" RENAME TO "tenants";
ALTER INDEX "Business_pkey" RENAME TO "tenants_pkey";
ALTER TABLE "BusinessSettings" RENAME TO "business_settings";
ALTER INDEX "BusinessSettings_pkey" RENAME TO "business_settings_pkey";
ALTER TABLE "Permission" RENAME TO "permissions";
ALTER INDEX "Permission_pkey" RENAME TO "permissions_pkey";
ALTER TABLE "Role" RENAME TO "roles";
ALTER INDEX "Role_pkey" RENAME TO "roles_pkey";
ALTER TABLE "RolePermission" RENAME TO "role_permissions";
ALTER INDEX "RolePermission_pkey" RENAME TO "role_permissions_pkey";
ALTER TABLE "Membership" RENAME TO "tenant_memberships";
ALTER INDEX "Membership_pkey" RENAME TO "tenant_memberships_pkey";
ALTER TABLE "Invitation" RENAME TO "tenant_invitations";
ALTER INDEX "Invitation_pkey" RENAME TO "tenant_invitations_pkey";
ALTER TABLE "Branch" RENAME TO "branches";
ALTER INDEX "Branch_pkey" RENAME TO "branches_pkey";
ALTER TABLE "Warehouse" RENAME TO "warehouses";
ALTER INDEX "Warehouse_pkey" RENAME TO "warehouses_pkey";
ALTER TABLE "AuditLog" RENAME TO "audit_logs";
ALTER INDEX "AuditLog_pkey" RENAME TO "audit_logs_pkey";
ALTER TABLE "Unit" RENAME TO "units_of_measure";
ALTER INDEX "Unit_pkey" RENAME TO "units_of_measure_pkey";
ALTER TABLE "Category" RENAME TO "product_categories";
ALTER INDEX "Category_pkey" RENAME TO "product_categories_pkey";
ALTER TABLE "Product" RENAME TO "products";
ALTER INDEX "Product_pkey" RENAME TO "products_pkey";
ALTER TABLE "ProductVariant" RENAME TO "product_variants";
ALTER INDEX "ProductVariant_pkey" RENAME TO "product_variants_pkey";
ALTER TABLE "Batch" RENAME TO "inventory_batches";
ALTER INDEX "Batch_pkey" RENAME TO "inventory_batches_pkey";
ALTER TABLE "StockLevel" RENAME TO "stock_balances";
ALTER INDEX "StockLevel_pkey" RENAME TO "stock_balances_pkey";
ALTER TABLE "StockMovement" RENAME TO "inventory_movements";
ALTER INDEX "StockMovement_pkey" RENAME TO "inventory_movements_pkey";
ALTER TABLE "StockAdjustment" RENAME TO "stock_adjustments";
ALTER INDEX "StockAdjustment_pkey" RENAME TO "stock_adjustments_pkey";
ALTER TABLE "StockAdjustmentItem" RENAME TO "stock_adjustment_items";
ALTER INDEX "StockAdjustmentItem_pkey" RENAME TO "stock_adjustment_items_pkey";
ALTER TABLE "StockTransfer" RENAME TO "stock_transfers";
ALTER INDEX "StockTransfer_pkey" RENAME TO "stock_transfers_pkey";
ALTER TABLE "StockTransferItem" RENAME TO "stock_transfer_items";
ALTER INDEX "StockTransferItem_pkey" RENAME TO "stock_transfer_items_pkey";
ALTER TABLE "Customer" RENAME TO "customers";
ALTER INDEX "Customer_pkey" RENAME TO "customers_pkey";
ALTER TABLE "CustomerAddress" RENAME TO "customer_addresses";
ALTER INDEX "CustomerAddress_pkey" RENAME TO "customer_addresses_pkey";
ALTER TABLE "CustomerNote" RENAME TO "customer_notes";
ALTER INDEX "CustomerNote_pkey" RENAME TO "customer_notes_pkey";
ALTER TABLE "CustomerDebt" RENAME TO "customer_debts";
ALTER INDEX "CustomerDebt_pkey" RENAME TO "customer_debts_pkey";
ALTER TABLE "DebtPayment" RENAME TO "debt_payments";
ALTER INDEX "DebtPayment_pkey" RENAME TO "debt_payments_pkey";
ALTER TABLE "Sale" RENAME TO "sales";
ALTER INDEX "Sale_pkey" RENAME TO "sales_pkey";
ALTER TABLE "SaleItem" RENAME TO "sale_items";
ALTER INDEX "SaleItem_pkey" RENAME TO "sale_items_pkey";
ALTER TABLE "Invoice" RENAME TO "sales_invoices";
ALTER INDEX "Invoice_pkey" RENAME TO "sales_invoices_pkey";
ALTER TABLE "Payment" RENAME TO "payments";
ALTER INDEX "Payment_pkey" RENAME TO "payments_pkey";
ALTER TABLE "PaymentAllocation" RENAME TO "payment_allocations";
ALTER INDEX "PaymentAllocation_pkey" RENAME TO "payment_allocations_pkey";
ALTER TABLE "SalesReturn" RENAME TO "sales_returns";
ALTER INDEX "SalesReturn_pkey" RENAME TO "sales_returns_pkey";
ALTER TABLE "SalesReturnItem" RENAME TO "sales_return_items";
ALTER INDEX "SalesReturnItem_pkey" RENAME TO "sales_return_items_pkey";
ALTER TABLE "Supplier" RENAME TO "suppliers";
ALTER INDEX "Supplier_pkey" RENAME TO "suppliers_pkey";
ALTER TABLE "PurchaseOrder" RENAME TO "purchase_orders";
ALTER INDEX "PurchaseOrder_pkey" RENAME TO "purchase_orders_pkey";
ALTER TABLE "PurchaseOrderItem" RENAME TO "purchase_order_items";
ALTER INDEX "PurchaseOrderItem_pkey" RENAME TO "purchase_order_items_pkey";
ALTER TABLE "Purchase" RENAME TO "goods_receipts";
ALTER INDEX "Purchase_pkey" RENAME TO "goods_receipts_pkey";
ALTER TABLE "PurchaseItem" RENAME TO "goods_receipt_items";
ALTER INDEX "PurchaseItem_pkey" RENAME TO "goods_receipt_items_pkey";
ALTER TABLE "SupplierPayment" RENAME TO "supplier_payments";
ALTER INDEX "SupplierPayment_pkey" RENAME TO "supplier_payments_pkey";
ALTER TABLE "PurchaseReturn" RENAME TO "purchase_returns";
ALTER INDEX "PurchaseReturn_pkey" RENAME TO "purchase_returns_pkey";
ALTER TABLE "PurchaseReturnItem" RENAME TO "purchase_return_items";
ALTER INDEX "PurchaseReturnItem_pkey" RENAME TO "purchase_return_items_pkey";
ALTER TABLE "ExpenseCategory" RENAME TO "expense_categories";
ALTER INDEX "ExpenseCategory_pkey" RENAME TO "expense_categories_pkey";
ALTER TABLE "Expense" RENAME TO "expenses";
ALTER INDEX "Expense_pkey" RENAME TO "expenses_pkey";
ALTER TABLE "AutomationRule" RENAME TO "automation_rules";
ALTER INDEX "AutomationRule_pkey" RENAME TO "automation_rules_pkey";
ALTER TABLE "AutomationTrigger" RENAME TO "automation_triggers";
ALTER INDEX "AutomationTrigger_pkey" RENAME TO "automation_triggers_pkey";
ALTER TABLE "AutomationAction" RENAME TO "automation_actions";
ALTER INDEX "AutomationAction_pkey" RENAME TO "automation_actions_pkey";
ALTER TABLE "AutomationExecution" RENAME TO "automation_executions";
ALTER INDEX "AutomationExecution_pkey" RENAME TO "automation_executions_pkey";
ALTER TABLE "ScheduledJob" RENAME TO "scheduled_jobs";
ALTER INDEX "ScheduledJob_pkey" RENAME TO "scheduled_jobs_pkey";
ALTER TABLE "NotificationTemplate" RENAME TO "notification_templates";
ALTER INDEX "NotificationTemplate_pkey" RENAME TO "notification_templates_pkey";
ALTER TABLE "Notification" RENAME TO "notifications";
ALTER INDEX "Notification_pkey" RENAME TO "notifications_pkey";
ALTER TABLE "NotificationLog" RENAME TO "notification_logs";
ALTER INDEX "NotificationLog_pkey" RENAME TO "notification_logs_pkey";
ALTER TABLE "WhatsAppMessage" RENAME TO "whatsapp_messages";
ALTER INDEX "WhatsAppMessage_pkey" RENAME TO "whatsapp_messages_pkey";
ALTER TABLE "SMSMessage" RENAME TO "sms_messages";
ALTER INDEX "SMSMessage_pkey" RENAME TO "sms_messages_pkey";
ALTER TABLE "EmailMessage" RENAME TO "email_messages";
ALTER INDEX "EmailMessage_pkey" RENAME TO "email_messages_pkey";

-- 6. Indexes.
ALTER INDEX "User_email_key" RENAME TO "users_email_key";
ALTER INDEX "Session_refreshTokenHash_key" RENAME TO "auth_sessions_refresh_token_hash_key";
ALTER INDEX "Session_userId_idx" RENAME TO "auth_sessions_user_id_idx";
ALTER INDEX "Business_slug_key" RENAME TO "tenants_slug_key";
ALTER INDEX "Business_status_idx" RENAME TO "tenants_status_idx";
ALTER INDEX "BusinessSettings_businessId_key" RENAME TO "business_settings_tenant_id_key";
ALTER INDEX "Permission_key_key" RENAME TO "permissions_key_key";
ALTER INDEX "Role_businessId_idx" RENAME TO "roles_tenant_id_idx";
ALTER INDEX "Role_businessId_slug_key" RENAME TO "roles_tenant_id_slug_key";
ALTER INDEX "Membership_userId_idx" RENAME TO "tenant_memberships_user_id_idx";
ALTER INDEX "Membership_businessId_userId_key" RENAME TO "tenant_memberships_tenant_id_user_id_key";
ALTER INDEX "Invitation_tokenHash_key" RENAME TO "tenant_invitations_token_hash_key";
ALTER INDEX "Invitation_businessId_email_idx" RENAME TO "tenant_invitations_tenant_id_email_idx";
ALTER INDEX "Branch_businessId_idx" RENAME TO "branches_tenant_id_idx";
ALTER INDEX "Branch_businessId_code_key" RENAME TO "branches_tenant_id_code_key";
ALTER INDEX "Warehouse_businessId_idx" RENAME TO "warehouses_tenant_id_idx";
ALTER INDEX "Warehouse_branchId_idx" RENAME TO "warehouses_branch_id_idx";
ALTER INDEX "Warehouse_businessId_code_key" RENAME TO "warehouses_tenant_id_code_key";
ALTER INDEX "AuditLog_businessId_createdAt_idx" RENAME TO "audit_logs_tenant_id_created_at_idx";
ALTER INDEX "AuditLog_entityType_entityId_idx" RENAME TO "audit_logs_entity_type_entity_id_idx";
ALTER INDEX "Unit_businessId_idx" RENAME TO "units_of_measure_tenant_id_idx";
ALTER INDEX "Unit_businessId_symbol_key" RENAME TO "units_of_measure_tenant_id_symbol_key";
ALTER INDEX "Category_businessId_idx" RENAME TO "product_categories_tenant_id_idx";
ALTER INDEX "Category_businessId_parentId_idx" RENAME TO "product_categories_tenant_id_parent_id_idx";
ALTER INDEX "Category_businessId_name_key" RENAME TO "product_categories_tenant_id_name_key";
ALTER INDEX "Product_businessId_idx" RENAME TO "products_tenant_id_idx";
ALTER INDEX "Product_businessId_categoryId_idx" RENAME TO "products_tenant_id_category_id_idx";
ALTER INDEX "Product_businessId_sku_key" RENAME TO "products_tenant_id_sku_key";
ALTER INDEX "Product_businessId_barcode_key" RENAME TO "products_tenant_id_barcode_key";
ALTER INDEX "ProductVariant_businessId_productId_idx" RENAME TO "product_variants_tenant_id_product_id_idx";
ALTER INDEX "ProductVariant_businessId_sku_key" RENAME TO "product_variants_tenant_id_sku_key";
ALTER INDEX "ProductVariant_businessId_barcode_key" RENAME TO "product_variants_tenant_id_barcode_key";
ALTER INDEX "Batch_businessId_expiryDate_idx" RENAME TO "inventory_batches_tenant_id_expiry_date_idx";
ALTER INDEX "Batch_businessId_warehouseId_productId_variantId_batchNumbe_key" RENAME TO "inventory_batches_tenant_id_warehouse_id_product_id_variant_key";
ALTER INDEX "StockLevel_businessId_warehouseId_idx" RENAME TO "stock_balances_tenant_id_warehouse_id_idx";
ALTER INDEX "StockLevel_businessId_productId_idx" RENAME TO "stock_balances_tenant_id_product_id_idx";
ALTER INDEX "StockLevel_businessId_warehouseId_productId_variantId_key" RENAME TO "stock_balances_tenant_id_warehouse_id_product_id_variant_id_key";
ALTER INDEX "StockMovement_businessId_warehouseId_productId_idx" RENAME TO "inventory_movements_tenant_id_warehouse_id_product_id_idx";
ALTER INDEX "StockMovement_businessId_createdAt_idx" RENAME TO "inventory_movements_tenant_id_created_at_idx";
ALTER INDEX "StockMovement_businessId_referenceType_referenceId_idx" RENAME TO "inventory_movements_tenant_id_reference_type_reference_id_idx";
ALTER INDEX "StockAdjustment_businessId_warehouseId_idx" RENAME TO "stock_adjustments_tenant_id_warehouse_id_idx";
ALTER INDEX "StockAdjustmentItem_movementId_key" RENAME TO "stock_adjustment_items_movement_id_key";
ALTER INDEX "StockAdjustmentItem_businessId_adjustmentId_idx" RENAME TO "stock_adjustment_items_tenant_id_adjustment_id_idx";
ALTER INDEX "StockTransfer_businessId_idx" RENAME TO "stock_transfers_tenant_id_idx";
ALTER INDEX "StockTransfer_businessId_fromWarehouseId_idx" RENAME TO "stock_transfers_tenant_id_from_warehouse_id_idx";
ALTER INDEX "StockTransfer_businessId_toWarehouseId_idx" RENAME TO "stock_transfers_tenant_id_to_warehouse_id_idx";
ALTER INDEX "StockTransferItem_outboundMovementId_key" RENAME TO "stock_transfer_items_outbound_movement_id_key";
ALTER INDEX "StockTransferItem_inboundMovementId_key" RENAME TO "stock_transfer_items_inbound_movement_id_key";
ALTER INDEX "StockTransferItem_businessId_transferId_idx" RENAME TO "stock_transfer_items_tenant_id_transfer_id_idx";
ALTER INDEX "Customer_businessId_idx" RENAME TO "customers_tenant_id_idx";
ALTER INDEX "Customer_businessId_phone_key" RENAME TO "customers_tenant_id_phone_key";
ALTER INDEX "CustomerAddress_businessId_customerId_idx" RENAME TO "customer_addresses_tenant_id_customer_id_idx";
ALTER INDEX "CustomerNote_businessId_customerId_idx" RENAME TO "customer_notes_tenant_id_customer_id_idx";
ALTER INDEX "CustomerDebt_invoiceId_key" RENAME TO "customer_debts_invoice_id_key";
ALTER INDEX "CustomerDebt_businessId_customerId_idx" RENAME TO "customer_debts_tenant_id_customer_id_idx";
ALTER INDEX "CustomerDebt_businessId_dueDate_idx" RENAME TO "customer_debts_tenant_id_due_date_idx";
ALTER INDEX "CustomerDebt_businessId_status_idx" RENAME TO "customer_debts_tenant_id_status_idx";
ALTER INDEX "DebtPayment_businessId_debtId_idx" RENAME TO "debt_payments_tenant_id_debt_id_idx";
ALTER INDEX "DebtPayment_businessId_paidAt_idx" RENAME TO "debt_payments_tenant_id_paid_at_idx";
ALTER INDEX "Sale_businessId_customerId_idx" RENAME TO "sales_tenant_id_customer_id_idx";
ALTER INDEX "Sale_businessId_soldAt_idx" RENAME TO "sales_tenant_id_sold_at_idx";
ALTER INDEX "Sale_businessId_branchId_idx" RENAME TO "sales_tenant_id_branch_id_idx";
ALTER INDEX "Sale_businessId_saleNumber_key" RENAME TO "sales_tenant_id_sale_number_key";
ALTER INDEX "SaleItem_movementId_key" RENAME TO "sale_items_movement_id_key";
ALTER INDEX "SaleItem_businessId_saleId_idx" RENAME TO "sale_items_tenant_id_sale_id_idx";
ALTER INDEX "SaleItem_businessId_productId_idx" RENAME TO "sale_items_tenant_id_product_id_idx";
ALTER INDEX "Invoice_saleId_key" RENAME TO "sales_invoices_sale_id_key";
ALTER INDEX "Invoice_businessId_customerId_idx" RENAME TO "sales_invoices_tenant_id_customer_id_idx";
ALTER INDEX "Invoice_businessId_dueDate_idx" RENAME TO "sales_invoices_tenant_id_due_date_idx";
ALTER INDEX "Invoice_businessId_status_idx" RENAME TO "sales_invoices_tenant_id_status_idx";
ALTER INDEX "Invoice_businessId_invoiceNumber_key" RENAME TO "sales_invoices_tenant_id_invoice_number_key";
ALTER INDEX "Payment_businessId_invoiceId_idx" RENAME TO "payments_tenant_id_invoice_id_idx";
ALTER INDEX "Payment_businessId_customerId_idx" RENAME TO "payments_tenant_id_customer_id_idx";
ALTER INDEX "Payment_businessId_paidAt_idx" RENAME TO "payments_tenant_id_paid_at_idx";
ALTER INDEX "PaymentAllocation_businessId_paymentId_idx" RENAME TO "payment_allocations_tenant_id_payment_id_idx";
ALTER INDEX "PaymentAllocation_businessId_invoiceId_idx" RENAME TO "payment_allocations_tenant_id_invoice_id_idx";
ALTER INDEX "PaymentAllocation_businessId_debtId_idx" RENAME TO "payment_allocations_tenant_id_debt_id_idx";
ALTER INDEX "SalesReturn_businessId_saleId_idx" RENAME TO "sales_returns_tenant_id_sale_id_idx";
ALTER INDEX "SalesReturn_businessId_returnNumber_key" RENAME TO "sales_returns_tenant_id_return_number_key";
ALTER INDEX "SalesReturnItem_movementId_key" RENAME TO "sales_return_items_movement_id_key";
ALTER INDEX "SalesReturnItem_businessId_returnId_idx" RENAME TO "sales_return_items_tenant_id_return_id_idx";
ALTER INDEX "Supplier_businessId_idx" RENAME TO "suppliers_tenant_id_idx";
ALTER INDEX "PurchaseOrder_businessId_supplierId_idx" RENAME TO "purchase_orders_tenant_id_supplier_id_idx";
ALTER INDEX "PurchaseOrder_businessId_orderNumber_key" RENAME TO "purchase_orders_tenant_id_order_number_key";
ALTER INDEX "PurchaseOrderItem_businessId_orderId_idx" RENAME TO "purchase_order_items_tenant_id_order_id_idx";
ALTER INDEX "Purchase_businessId_supplierId_idx" RENAME TO "goods_receipts_tenant_id_supplier_id_idx";
ALTER INDEX "Purchase_businessId_warehouseId_idx" RENAME TO "goods_receipts_tenant_id_warehouse_id_idx";
ALTER INDEX "Purchase_businessId_purchaseNumber_key" RENAME TO "goods_receipts_tenant_id_purchase_number_key";
ALTER INDEX "PurchaseItem_movementId_key" RENAME TO "goods_receipt_items_movement_id_key";
ALTER INDEX "PurchaseItem_businessId_purchaseId_idx" RENAME TO "goods_receipt_items_tenant_id_purchase_id_idx";
ALTER INDEX "SupplierPayment_businessId_supplierId_idx" RENAME TO "supplier_payments_tenant_id_supplier_id_idx";
ALTER INDEX "SupplierPayment_businessId_purchaseId_idx" RENAME TO "supplier_payments_tenant_id_purchase_id_idx";
ALTER INDEX "PurchaseReturn_businessId_purchaseId_idx" RENAME TO "purchase_returns_tenant_id_purchase_id_idx";
ALTER INDEX "PurchaseReturn_businessId_returnNumber_key" RENAME TO "purchase_returns_tenant_id_return_number_key";
ALTER INDEX "PurchaseReturnItem_movementId_key" RENAME TO "purchase_return_items_movement_id_key";
ALTER INDEX "PurchaseReturnItem_businessId_returnId_idx" RENAME TO "purchase_return_items_tenant_id_return_id_idx";
ALTER INDEX "ExpenseCategory_businessId_idx" RENAME TO "expense_categories_tenant_id_idx";
ALTER INDEX "ExpenseCategory_businessId_name_key" RENAME TO "expense_categories_tenant_id_name_key";
ALTER INDEX "Expense_businessId_categoryId_idx" RENAME TO "expenses_tenant_id_category_id_idx";
ALTER INDEX "Expense_businessId_expenseDate_idx" RENAME TO "expenses_tenant_id_expense_date_idx";
ALTER INDEX "AutomationRule_businessId_idx" RENAME TO "automation_rules_tenant_id_idx";
ALTER INDEX "AutomationRule_businessId_name_key" RENAME TO "automation_rules_tenant_id_name_key";
ALTER INDEX "AutomationTrigger_businessId_ruleId_idx" RENAME TO "automation_triggers_tenant_id_rule_id_idx";
ALTER INDEX "AutomationAction_businessId_ruleId_idx" RENAME TO "automation_actions_tenant_id_rule_id_idx";
ALTER INDEX "AutomationExecution_idempotencyKey_key" RENAME TO "automation_executions_idempotency_key_key";
ALTER INDEX "AutomationExecution_businessId_ruleId_idx" RENAME TO "automation_executions_tenant_id_rule_id_idx";
ALTER INDEX "AutomationExecution_businessId_debtId_idx" RENAME TO "automation_executions_tenant_id_debt_id_idx";
ALTER INDEX "AutomationExecution_businessId_stockLevelId_idx" RENAME TO "automation_executions_tenant_id_stock_level_id_idx";
ALTER INDEX "AutomationExecution_businessId_status_idx" RENAME TO "automation_executions_tenant_id_status_idx";
ALTER INDEX "ScheduledJob_idempotencyKey_key" RENAME TO "scheduled_jobs_idempotency_key_key";
ALTER INDEX "ScheduledJob_businessId_status_runAt_idx" RENAME TO "scheduled_jobs_tenant_id_status_run_at_idx";
ALTER INDEX "NotificationTemplate_businessId_idx" RENAME TO "notification_templates_tenant_id_idx";
ALTER INDEX "NotificationTemplate_businessId_key_channel_key" RENAME TO "notification_templates_tenant_id_key_channel_key";
ALTER INDEX "Notification_businessId_customerId_idx" RENAME TO "notifications_tenant_id_customer_id_idx";
ALTER INDEX "Notification_businessId_userId_idx" RENAME TO "notifications_tenant_id_user_id_idx";
ALTER INDEX "Notification_businessId_status_idx" RENAME TO "notifications_tenant_id_status_idx";
ALTER INDEX "NotificationLog_businessId_notificationId_idx" RENAME TO "notification_logs_tenant_id_notification_id_idx";
ALTER INDEX "NotificationLog_businessId_status_idx" RENAME TO "notification_logs_tenant_id_status_idx";
ALTER INDEX "WhatsAppMessage_businessId_notificationId_idx" RENAME TO "whatsapp_messages_tenant_id_notification_id_idx";
ALTER INDEX "WhatsAppMessage_businessId_status_idx" RENAME TO "whatsapp_messages_tenant_id_status_idx";
ALTER INDEX "SMSMessage_businessId_notificationId_idx" RENAME TO "sms_messages_tenant_id_notification_id_idx";
ALTER INDEX "SMSMessage_businessId_status_idx" RENAME TO "sms_messages_tenant_id_status_idx";
ALTER INDEX "EmailMessage_businessId_notificationId_idx" RENAME TO "email_messages_tenant_id_notification_id_idx";
ALTER INDEX "EmailMessage_businessId_status_idx" RENAME TO "email_messages_tenant_id_status_idx";

-- 7. Foreign keys.
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "roles" ADD CONSTRAINT "roles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tenant_memberships" ADD CONSTRAINT "tenant_memberships_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tenant_memberships" ADD CONSTRAINT "tenant_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tenant_memberships" ADD CONSTRAINT "tenant_memberships_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant_invitations" ADD CONSTRAINT "tenant_invitations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tenant_invitations" ADD CONSTRAINT "tenant_invitations_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant_invitations" ADD CONSTRAINT "tenant_invitations_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "branches" ADD CONSTRAINT "branches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "units_of_measure" ADD CONSTRAINT "units_of_measure_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "product_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "products" ADD CONSTRAINT "products_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units_of_measure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_performed_by_id_fkey" FOREIGN KEY ("performed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_adjustment_id_fkey" FOREIGN KEY ("adjustment_id") REFERENCES "stock_adjustments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_adjustment_items" ADD CONSTRAINT "stock_adjustment_items_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_from_warehouse_id_fkey" FOREIGN KEY ("from_warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_to_warehouse_id_fkey" FOREIGN KEY ("to_warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "stock_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_outbound_movement_id_fkey" FOREIGN KEY ("outbound_movement_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_inbound_movement_id_fkey" FOREIGN KEY ("inbound_movement_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_notes" ADD CONSTRAINT "customer_notes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_notes" ADD CONSTRAINT "customer_notes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_notes" ADD CONSTRAINT "customer_notes_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "customer_debts" ADD CONSTRAINT "customer_debts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_debts" ADD CONSTRAINT "customer_debts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_debts" ADD CONSTRAINT "customer_debts_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "sales_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "debt_payments" ADD CONSTRAINT "debt_payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "debt_payments" ADD CONSTRAINT "debt_payments_debt_id_fkey" FOREIGN KEY ("debt_id") REFERENCES "customer_debts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "debt_payments" ADD CONSTRAINT "debt_payments_collected_by_id_fkey" FOREIGN KEY ("collected_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sales" ADD CONSTRAINT "sales_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales" ADD CONSTRAINT "sales_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales" ADD CONSTRAINT "sales_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales" ADD CONSTRAINT "sales_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales" ADD CONSTRAINT "sales_cashier_id_fkey" FOREIGN KEY ("cashier_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "sales_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_received_by_id_fkey" FOREIGN KEY ("received_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "sales_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_debt_id_fkey" FOREIGN KEY ("debt_id") REFERENCES "customer_debts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_processed_by_id_fkey" FOREIGN KEY ("processed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "sales_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_sale_item_id_fkey" FOREIGN KEY ("sale_item_id") REFERENCES "sale_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_ordered_by_id_fkey" FOREIGN KEY ("ordered_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_received_by_id_fkey" FOREIGN KEY ("received_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "goods_receipts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "goods_receipts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_paid_by_id_fkey" FOREIGN KEY ("paid_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "goods_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_processed_by_id_fkey" FOREIGN KEY ("processed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "purchase_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_purchase_item_id_fkey" FOREIGN KEY ("purchase_item_id") REFERENCES "goods_receipt_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_paid_by_id_fkey" FOREIGN KEY ("paid_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "automation_triggers" ADD CONSTRAINT "automation_triggers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "automation_triggers" ADD CONSTRAINT "automation_triggers_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "automation_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "automation_actions" ADD CONSTRAINT "automation_actions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "automation_actions" ADD CONSTRAINT "automation_actions_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "automation_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "automation_actions" ADD CONSTRAINT "automation_actions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "notification_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "automation_executions" ADD CONSTRAINT "automation_executions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "automation_executions" ADD CONSTRAINT "automation_executions_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "automation_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "automation_executions" ADD CONSTRAINT "automation_executions_trigger_id_fkey" FOREIGN KEY ("trigger_id") REFERENCES "automation_triggers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "automation_executions" ADD CONSTRAINT "automation_executions_debt_id_fkey" FOREIGN KEY ("debt_id") REFERENCES "customer_debts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "automation_executions" ADD CONSTRAINT "automation_executions_stock_level_id_fkey" FOREIGN KEY ("stock_level_id") REFERENCES "stock_balances"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_templates" ADD CONSTRAINT "notification_templates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "notification_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "automation_executions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE SET NULL ON UPDATE CASCADE;
