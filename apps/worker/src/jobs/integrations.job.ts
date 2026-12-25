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
  const fanned = await fanOutEvents(prisma);
  const sent = await deliverDueWebhooks(prisma, { key, fetch, allowPrivate });
  if (fanned.events || sent.sent) logger.info("Webhooks processed", { ...fanned, ...sent });
  return { ...fanned, ...sent };
}
