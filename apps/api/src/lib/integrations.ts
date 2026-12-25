import { resolveIntegrationKey, type IntegrationKey } from "@daljir/database";
import { AppError } from "./errors.js";
import { env } from "./env.js";

const key = resolveIntegrationKey(env.INTEGRATIONS_ENCRYPTION_KEY, env.NODE_ENV);

/** The key that encrypts integration secrets; 503 when production has none set. */
export function integrationKey(): IntegrationKey {
  if (!key) {
    throw new AppError(
      503,
      "INTEGRATIONS_NOT_CONFIGURED",
      "Integrations are not set up on this server (INTEGRATIONS_ENCRYPTION_KEY is missing)",
    );
  }
  return key;
}

/** Webhooks may call private addresses only outside production, or when explicitly allowed. */
export const allowPrivateWebhooks = env.WEBHOOKS_ALLOW_PRIVATE || env.NODE_ENV !== "production";
