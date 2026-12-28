-- Daljir One: mobile money at the till (ADR-0018).
-- A payment request can now be made at POS before the sale exists. It has no debt (and maybe
-- no customer); the sale it paid is linked when the till checks out.

ALTER TABLE "payment_requests" ADD COLUMN "purpose" VARCHAR(16) NOT NULL DEFAULT 'DEBT';
ALTER TABLE "payment_requests" ADD COLUMN "session_id" UUID;
ALTER TABLE "payment_requests" ADD COLUMN "sale_id" UUID;
ALTER TABLE "payment_requests" ALTER COLUMN "debt_id" DROP NOT NULL;
ALTER TABLE "payment_requests" ALTER COLUMN "customer_id" DROP NOT NULL;

-- A debt request always names its debt and customer; a till request always names its session.
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_purpose_check" CHECK (
  ("purpose" = 'DEBT' AND "debt_id" IS NOT NULL AND "customer_id" IS NOT NULL AND "sale_id" IS NULL)
  OR ("purpose" = 'POS_SALE' AND "session_id" IS NOT NULL AND "debt_id" IS NULL)
);

-- CreateIndex
CREATE INDEX "payment_requests_sale_id_idx" ON "payment_requests"("sale_id");

-- CreateIndex
CREATE INDEX "payment_requests_session_id_idx" ON "payment_requests"("session_id");

-- AddForeignKey
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "cashier_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
