-- Morning brief preferences, per person per business.
ALTER TABLE "tenant_memberships" ADD COLUMN "morning_brief" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tenant_memberships" ADD COLUMN "morning_brief_channel" VARCHAR(16) NOT NULL DEFAULT 'EMAIL';

-- Assistant conversations can happen on the web or on WhatsApp.
ALTER TABLE "ai_conversations" ADD COLUMN "channel" VARCHAR(16) NOT NULL DEFAULT 'WEB';

CREATE TABLE "morning_briefs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "brief_date" DATE NOT NULL,
    "channel" VARCHAR(16) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "content" TEXT NOT NULL,
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "morning_briefs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "morning_briefs_tenant_id_user_id_brief_date_key" ON "morning_briefs"("tenant_id", "user_id", "brief_date");
ALTER TABLE "morning_briefs" ADD CONSTRAINT "morning_briefs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "morning_briefs" ADD CONSTRAINT "morning_briefs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "whatsapp_inbound" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "provider_message_id" TEXT NOT NULL,
    "from_phone" VARCHAR(32) NOT NULL,
    "user_id" UUID,
    "body" TEXT NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'RECEIVED',
    "reply" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answered_at" TIMESTAMP(3),
    CONSTRAINT "whatsapp_inbound_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "whatsapp_inbound_tenant_id_provider_message_id_key" ON "whatsapp_inbound"("tenant_id", "provider_message_id");
CREATE INDEX "whatsapp_inbound_tenant_id_created_at_idx" ON "whatsapp_inbound"("tenant_id", "created_at");
ALTER TABLE "whatsapp_inbound" ADD CONSTRAINT "whatsapp_inbound_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "whatsapp_inbound" ADD CONSTRAINT "whatsapp_inbound_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
