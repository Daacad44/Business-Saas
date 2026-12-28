-- Daljir One: business zakat calculator (ADR-0020).

-- CreateTable
CREATE TABLE "zakat_calculations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "cash" DECIMAL(18,2) NOT NULL,
    "inventory_cost" DECIMAL(18,2) NOT NULL,
    "inventory_selling" DECIMAL(18,2) NOT NULL,
    "receivables_good" DECIMAL(18,2) NOT NULL,
    "receivables_doubtful" DECIMAL(18,2) NOT NULL,
    "payables" DECIMAL(18,2) NOT NULL,
    "valuation" VARCHAR(16) NOT NULL,
    "nisab_basis" VARCHAR(16) NOT NULL,
    "metal_price_per_gram" DECIMAL(18,4) NOT NULL,
    "year_basis" VARCHAR(16) NOT NULL,
    "include_doubtful" BOOLEAN NOT NULL DEFAULT false,
    "other_assets" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "other_liabilities" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "zakatable_amount" DECIMAL(18,2) NOT NULL,
    "nisab_amount" DECIMAL(18,2) NOT NULL,
    "rate" DECIMAL(7,5) NOT NULL,
    "zakat_due" DECIMAL(18,2) NOT NULL,
    "notes" TEXT,
    "paid_amount" DECIMAL(18,2),
    "paid_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "zakat_calculations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "zakat_calculations_choices_check" CHECK (
      "valuation" IN ('COST', 'SELLING')
      AND "nisab_basis" IN ('GOLD', 'SILVER')
      AND "year_basis" IN ('LUNAR', 'SOLAR')
      AND "metal_price_per_gram" > 0
      AND "zakat_due" >= 0
    ),
    CONSTRAINT "zakat_calculations_paid_check" CHECK (("paid_amount" IS NULL) = ("paid_at" IS NULL))
);

-- CreateIndex
CREATE INDEX "zakat_calculations_tenant_id_created_at_idx" ON "zakat_calculations"("tenant_id", "created_at");

-- AddForeignKey
ALTER TABLE "zakat_calculations" ADD CONSTRAINT "zakat_calculations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zakat_calculations" ADD CONSTRAINT "zakat_calculations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
