-- Daljir One, Phase 3: product catalog and inventory engine.
-- Runs in one transaction. Data steps are at the end, after the DDL.

-- CreateEnum
CREATE TYPE "TrackingMethod" AS ENUM ('NONE', 'BATCH', 'SERIAL');
-- CreateEnum
CREATE TYPE "InventoryValuationMethod" AS ENUM ('FIFO', 'WEIGHTED_AVERAGE');
-- CreateEnum
CREATE TYPE "BrandStatus" AS ENUM ('ACTIVE', 'ARCHIVED');
-- CreateEnum
CREATE TYPE "SerialNumberStatus" AS ENUM ('IN_STOCK', 'IN_TRANSIT', 'SOLD', 'RETURNED', 'WRITTEN_OFF');
-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('ACTIVE', 'RELEASED', 'CONSUMED', 'EXPIRED');
-- CreateEnum
CREATE TYPE "StockCountStatus" AS ENUM ('DRAFT', 'POSTED', 'CANCELLED');
-- CreateEnum
CREATE TYPE "WarehouseLocationType" AS ENUM ('ZONE', 'AISLE', 'SHELF', 'BIN');
-- CreateEnum
CREATE TYPE "ReconciliationStatus" AS ENUM ('OK', 'MISMATCH');
-- AlterTable
ALTER TABLE "business_settings" ADD COLUMN     "inventory_valuation_method" "InventoryValuationMethod" NOT NULL DEFAULT 'WEIGHTED_AVERAGE';
-- AlterTable
ALTER TABLE "products" ADD COLUMN     "brand_id" UUID,
ADD COLUMN     "is_bundle" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tracking_method" "TrackingMethod" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "warranty_months" INTEGER;
-- AlterTable
ALTER TABLE "inventory_batches" ADD COLUMN     "manufacture_date" TIMESTAMP(3);
-- AlterTable
ALTER TABLE "inventory_movements" ALTER COLUMN "unit_cost" SET DATA TYPE DECIMAL(18,4);
-- AlterTable
ALTER TABLE "sale_items" ALTER COLUMN "cost_price_snapshot" SET DATA TYPE DECIMAL(18,4);
-- CreateTable
CREATE TABLE "product_brands" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "BrandStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "product_brands_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "product_barcodes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID,
    "product_unit_id" UUID,
    "code" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "product_barcodes_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "product_attributes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "product_attributes_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "product_attribute_values" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "attribute_id" UUID NOT NULL,
    "value" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "product_attribute_values_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "product_images" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID,
    "url" TEXT NOT NULL,
    "alt_text" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "product_images_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "product_units" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "conversion_factor" DECIMAL(18,6) NOT NULL,
    "selling_price" DECIMAL(18,2),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "product_units_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "product_bundles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "bundle_product_id" UUID NOT NULL,
    "component_product_id" UUID NOT NULL,
    "component_variant_id" UUID,
    "quantity" DECIMAL(18,3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "product_bundles_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "warehouse_locations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "parent_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "WarehouseLocationType" NOT NULL DEFAULT 'BIN',
    "status" "WarehouseStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "warehouse_locations_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "inventory_movement_allocations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "movement_id" UUID NOT NULL,
    "batch_id" UUID,
    "serial_number_id" UUID,
    "quantity" DECIMAL(18,3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inventory_movement_allocations_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "inventory_serial_numbers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID,
    "warehouse_id" UUID,
    "batch_id" UUID,
    "serial_number" TEXT NOT NULL,
    "status" "SerialNumberStatus" NOT NULL DEFAULT 'IN_STOCK',
    "warranty_expires_at" TIMESTAMP(3),
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sold_at" TIMESTAMP(3),
    "last_movement_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "inventory_serial_numbers_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "inventory_valuation_layers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID,
    "movement_id" UUID,
    "original_quantity" DECIMAL(18,3) NOT NULL,
    "remaining_quantity" DECIMAL(18,3) NOT NULL,
    "unit_cost" DECIMAL(18,4) NOT NULL,
    "remaining_value" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inventory_valuation_layers_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "inventory_reservations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID,
    "quantity" DECIMAL(18,3) NOT NULL,
    "status" "ReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "reference_type" TEXT,
    "reference_id" TEXT,
    "notes" TEXT,
    "expires_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "inventory_reservations_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "stock_counts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "count_number" TEXT NOT NULL,
    "status" "StockCountStatus" NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "created_by_id" UUID,
    "posted_by_id" UUID,
    "adjustment_id" UUID,
    "posted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "stock_counts_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "stock_count_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "count_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID,
    "batch_id" UUID,
    "expected_quantity" DECIMAL(18,3) NOT NULL,
    "counted_quantity" DECIMAL(18,3),
    "counted_serials" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "posted_system_quantity" DECIMAL(18,3),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "stock_count_items_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "inventory_reconciliation_runs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "status" "ReconciliationStatus" NOT NULL,
    "issue_count" INTEGER NOT NULL,
    "issues" JSONB NOT NULL DEFAULT '[]',
    "triggered_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inventory_reconciliation_runs_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE INDEX "product_brands_tenant_id_idx" ON "product_brands"("tenant_id");
-- CreateIndex
CREATE UNIQUE INDEX "product_brands_tenant_id_name_key" ON "product_brands"("tenant_id", "name");
-- CreateIndex
CREATE INDEX "product_barcodes_tenant_id_product_id_idx" ON "product_barcodes"("tenant_id", "product_id");
-- CreateIndex
CREATE UNIQUE INDEX "product_barcodes_tenant_id_code_key" ON "product_barcodes"("tenant_id", "code");
-- CreateIndex
CREATE UNIQUE INDEX "product_attributes_tenant_id_name_key" ON "product_attributes"("tenant_id", "name");
-- CreateIndex
CREATE INDEX "product_attribute_values_tenant_id_idx" ON "product_attribute_values"("tenant_id");
-- CreateIndex
CREATE UNIQUE INDEX "product_attribute_values_attribute_id_value_key" ON "product_attribute_values"("attribute_id", "value");
-- CreateIndex
CREATE INDEX "product_images_tenant_id_product_id_idx" ON "product_images"("tenant_id", "product_id");
-- CreateIndex
CREATE INDEX "product_units_tenant_id_idx" ON "product_units"("tenant_id");
-- CreateIndex
CREATE UNIQUE INDEX "product_units_product_id_unit_id_key" ON "product_units"("product_id", "unit_id");
-- CreateIndex
CREATE INDEX "product_bundles_tenant_id_bundle_product_id_idx" ON "product_bundles"("tenant_id", "bundle_product_id");
-- CreateIndex
CREATE INDEX "product_bundles_tenant_id_component_product_id_idx" ON "product_bundles"("tenant_id", "component_product_id");
-- CreateIndex
CREATE INDEX "warehouse_locations_tenant_id_warehouse_id_idx" ON "warehouse_locations"("tenant_id", "warehouse_id");
-- CreateIndex
CREATE UNIQUE INDEX "warehouse_locations_warehouse_id_code_key" ON "warehouse_locations"("warehouse_id", "code");
-- CreateIndex
CREATE INDEX "inventory_movement_allocations_tenant_id_movement_id_idx" ON "inventory_movement_allocations"("tenant_id", "movement_id");
-- CreateIndex
CREATE INDEX "inventory_movement_allocations_batch_id_idx" ON "inventory_movement_allocations"("batch_id");
-- CreateIndex
CREATE INDEX "inventory_movement_allocations_serial_number_id_idx" ON "inventory_movement_allocations"("serial_number_id");
-- CreateIndex
CREATE INDEX "inventory_serial_numbers_tenant_id_warehouse_id_product_id__idx" ON "inventory_serial_numbers"("tenant_id", "warehouse_id", "product_id", "status");
-- CreateIndex
CREATE INDEX "inventory_serial_numbers_tenant_id_serial_number_idx" ON "inventory_serial_numbers"("tenant_id", "serial_number");
-- CreateIndex
CREATE UNIQUE INDEX "inventory_serial_numbers_tenant_id_product_id_serial_number_key" ON "inventory_serial_numbers"("tenant_id", "product_id", "serial_number");
-- CreateIndex
CREATE INDEX "inventory_valuation_layers_tenant_id_warehouse_id_product_i_idx" ON "inventory_valuation_layers"("tenant_id", "warehouse_id", "product_id", "variant_id", "created_at");
-- CreateIndex
CREATE INDEX "inventory_reservations_tenant_id_status_idx" ON "inventory_reservations"("tenant_id", "status");
-- CreateIndex
CREATE INDEX "inventory_reservations_tenant_id_warehouse_id_product_id_idx" ON "inventory_reservations"("tenant_id", "warehouse_id", "product_id");
-- CreateIndex
CREATE INDEX "inventory_reservations_status_expires_at_idx" ON "inventory_reservations"("status", "expires_at");
-- CreateIndex
CREATE UNIQUE INDEX "stock_counts_adjustment_id_key" ON "stock_counts"("adjustment_id");
-- CreateIndex
CREATE INDEX "stock_counts_tenant_id_warehouse_id_status_idx" ON "stock_counts"("tenant_id", "warehouse_id", "status");
-- CreateIndex
CREATE UNIQUE INDEX "stock_counts_tenant_id_count_number_key" ON "stock_counts"("tenant_id", "count_number");
-- CreateIndex
CREATE INDEX "stock_count_items_tenant_id_count_id_idx" ON "stock_count_items"("tenant_id", "count_id");
-- CreateIndex
CREATE INDEX "inventory_reconciliation_runs_tenant_id_created_at_idx" ON "inventory_reconciliation_runs"("tenant_id", "created_at");
-- CreateIndex
CREATE INDEX "products_tenant_id_brand_id_idx" ON "products"("tenant_id", "brand_id");
-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "product_brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_brands" ADD CONSTRAINT "product_brands_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_barcodes" ADD CONSTRAINT "product_barcodes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_barcodes" ADD CONSTRAINT "product_barcodes_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_barcodes" ADD CONSTRAINT "product_barcodes_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_barcodes" ADD CONSTRAINT "product_barcodes_product_unit_id_fkey" FOREIGN KEY ("product_unit_id") REFERENCES "product_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_attributes" ADD CONSTRAINT "product_attributes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_attribute_values" ADD CONSTRAINT "product_attribute_values_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_attribute_values" ADD CONSTRAINT "product_attribute_values_attribute_id_fkey" FOREIGN KEY ("attribute_id") REFERENCES "product_attributes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_units" ADD CONSTRAINT "product_units_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_units" ADD CONSTRAINT "product_units_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_units" ADD CONSTRAINT "product_units_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units_of_measure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_bundles" ADD CONSTRAINT "product_bundles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_bundles" ADD CONSTRAINT "product_bundles_bundle_product_id_fkey" FOREIGN KEY ("bundle_product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_bundles" ADD CONSTRAINT "product_bundles_component_product_id_fkey" FOREIGN KEY ("component_product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "product_bundles" ADD CONSTRAINT "product_bundles_component_variant_id_fkey" FOREIGN KEY ("component_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_movement_allocations" ADD CONSTRAINT "inventory_movement_allocations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_movement_allocations" ADD CONSTRAINT "inventory_movement_allocations_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_movement_allocations" ADD CONSTRAINT "inventory_movement_allocations_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_movement_allocations" ADD CONSTRAINT "inventory_movement_allocations_serial_number_id_fkey" FOREIGN KEY ("serial_number_id") REFERENCES "inventory_serial_numbers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_serial_numbers" ADD CONSTRAINT "inventory_serial_numbers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_serial_numbers" ADD CONSTRAINT "inventory_serial_numbers_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_serial_numbers" ADD CONSTRAINT "inventory_serial_numbers_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_serial_numbers" ADD CONSTRAINT "inventory_serial_numbers_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_serial_numbers" ADD CONSTRAINT "inventory_serial_numbers_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_valuation_layers" ADD CONSTRAINT "inventory_valuation_layers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_valuation_layers" ADD CONSTRAINT "inventory_valuation_layers_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_valuation_layers" ADD CONSTRAINT "inventory_valuation_layers_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_valuation_layers" ADD CONSTRAINT "inventory_valuation_layers_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_valuation_layers" ADD CONSTRAINT "inventory_valuation_layers_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_count_id_fkey" FOREIGN KEY ("count_id") REFERENCES "stock_counts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "inventory_reconciliation_runs" ADD CONSTRAINT "inventory_reconciliation_runs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------
-- Backfill
-- ---------------------------------------------------------------------

-- 1. Existing barcodes move into product_barcodes, which is what scanning reads.
--    A variant code that repeats its product's code is kept once, on the product.
INSERT INTO "product_barcodes" ("id", "tenant_id", "product_id", "variant_id", "code", "is_primary", "created_at")
SELECT gen_random_uuid(), p."tenant_id", p."id", NULL, p."barcode", true, p."created_at"
FROM "products" p
WHERE p."barcode" IS NOT NULL AND btrim(p."barcode") <> ''
ON CONFLICT ("tenant_id", "code") DO NOTHING;

INSERT INTO "product_barcodes" ("id", "tenant_id", "product_id", "variant_id", "code", "is_primary", "created_at")
SELECT gen_random_uuid(), v."tenant_id", v."product_id", v."id", v."barcode", true, v."created_at"
FROM "product_variants" v
WHERE v."barcode" IS NOT NULL AND btrim(v."barcode") <> ''
ON CONFLICT ("tenant_id", "code") DO NOTHING;

-- 2. Movements that named a batch become batch allocations.
INSERT INTO "inventory_movement_allocations" ("id", "tenant_id", "movement_id", "batch_id", "quantity", "created_at")
SELECT gen_random_uuid(), m."tenant_id", m."id", m."batch_id", m."quantity", m."created_at"
FROM "inventory_movements" m
WHERE m."batch_id" IS NOT NULL;

-- 3. A batch's quantity is now the sum of its allocations. Before this phase
--    batches were created with a typed-in quantity that no movement backed,
--    so that number was never stock; it is replaced by the ledger figure.
UPDATE "inventory_batches" b
SET "quantity" = COALESCE((
  SELECT SUM(a."quantity") FROM "inventory_movement_allocations" a WHERE a."batch_id" = b."id"
), 0);

-- 4. Every stock line on hand gets one opening cost layer at the current
--    reference cost, so issues from existing stock have a cost to consume.
INSERT INTO "inventory_valuation_layers"
  ("id", "tenant_id", "warehouse_id", "product_id", "variant_id", "movement_id",
   "original_quantity", "remaining_quantity", "unit_cost", "remaining_value", "created_at")
SELECT gen_random_uuid(), s."tenant_id", s."warehouse_id", s."product_id", s."variant_id", NULL,
       s."quantity", s."quantity",
       COALESCE(v."cost_price", p."cost_price"),
       round(s."quantity" * COALESCE(v."cost_price", p."cost_price"), 4),
       now()
FROM "stock_balances" s
JOIN "products" p ON p."id" = s."product_id"
LEFT JOIN "product_variants" v ON v."id" = s."variant_id"
WHERE s."quantity" > 0;
