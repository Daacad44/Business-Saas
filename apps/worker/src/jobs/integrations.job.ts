import { deliverDueWebhooks, fanOutEvents, processDuePaymentRequests, resolveIntegrationKey } from "@daljir/database";
import { env } from "../env.js";
import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";

const key = resolveIntegrationKey(env.INTEGRATIONS_ENCRYPTION_KEY, env.NODE_ENV);
const allowPrivate = env.WEBHOOKS_ALLOW_PRIVATE || env.NODE_ENV !== "production";

/** Sends due mobile-money payment requests to their providers. */
export async function runPaymentRequests() {
  if (!key) return { processed: 0, skipped: "INTEGRATIONS_ENCRYPTION_KEY is not set" };
  const result = await processDuePaymentRequests(prisma, { key, fetch });
  if (result.processed) logger.info("Payment requests processed", result);
  return result;
}

/** Fans new events out to webhook endpoints, then sends what is due. */
export async function runWebhooks() {
  if (!key) return { events: 0, sent: 0, skipped: "INTEGRATIONS_ENCRYPTION_KEY is not set" };
  // Up to 20 batches a tick, so a busy period never leaves the outbox behind.
  const fanned = { events: 0, deliveries: 0 };
  for (let batch = 0; batch < 20; batch += 1) {
    const result = await fanOutEvents(prisma);
    fanned.events += result.events;
    fanned.deliveries += result.deliveries;
    if (result.events < 200) break;
  }
  const sent = await deliverDueWebhooks(prisma, { key, fetch, allowPrivate });
  if (fanned.events || sent.sent) logger.info("Webhooks processed", { ...fanned, ...sent });
  return { ...fanned, ...sent };
}
