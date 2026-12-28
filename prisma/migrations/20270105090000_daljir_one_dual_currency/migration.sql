-- Daljir One: a second currency at the till (ADR-0019).
-- Books stay in the base currency; cash in the second currency is converted at the
-- business's rate, and the payment keeps what was handed over and the rate used.

-- AlterTable
ALTER TABLE "business_settings" ADD COLUMN "second_currency" VARCHAR(8),
ADD COLUMN "cash_rounding_step" DECIMAL(18,2);

-- AlterTable
ALTER TABLE "payments" ADD COLUMN "tender_currency" VARCHAR(8),
ADD COLUMN "tender_amount" DECIMAL(18,2),
ADD COLUMN "exchange_rate" DECIMAL(18,6);

-- A payment in another currency carries both its amount and its rate.
ALTER TABLE "payments" ADD CONSTRAINT "payments_tender_currency_check" CHECK (
  ("tender_currency" IS NULL AND "tender_amount" IS NULL AND "exchange_rate" IS NULL)
  OR ("tender_currency" IS NOT NULL AND "tender_amount" > 0 AND "exchange_rate" > 0)
);

-- CreateTable
CREATE TABLE "exchange_rates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "currency" VARCHAR(8) NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "set_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exchange_rates_rate_check" CHECK ("rate" > 0)
);

-- CreateIndex
CREATE INDEX "exchange_rates_tenant_id_currency_created_at_idx" ON "exchange_rates"("tenant_id", "currency", "created_at");

-- AddForeignKey
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_set_by_id_fkey" FOREIGN KEY ("set_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
