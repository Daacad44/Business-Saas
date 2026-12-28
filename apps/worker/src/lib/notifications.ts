import { businessMessagingConfig, resolveIntegrationKey } from "@daljir/database";
import {
  createNotificationsService,
  resolveDriver as resolveBusinessDriver,
  type DriversConfig,
} from "@daljir/notifications";
import { env } from "../env.js";
import { logger } from "./logger.js";
import { prisma } from "./prisma.js";

/**
 * The single canonical notifications implementation lives in
 * `@daljir/notifications`. This file only wires it up with THIS app's
 * Prisma client, logger, and env-derived provider configuration
 * (dependency injection) — `apps/api` wires the same package
 * independently with its own env schema in
 * `apps/api/src/modules/notifications/service.ts`.
 */
const drivers: DriversConfig = {
  ...(env.WHATSAPP_API_URL && env.WHATSAPP_API_TOKEN
    ? {
        whatsapp: {
          apiUrl: env.WHATSAPP_API_URL,
          apiToken: env.WHATSAPP_API_TOKEN,
          fromPhoneId: env.WHATSAPP_FROM_PHONE_ID,
        },
      }
    : {}),
  ...(env.SMS_API_URL && env.SMS_API_KEY
    ? {
        sms: {
          apiUrl: env.SMS_API_URL,
          apiKey: env.SMS_API_KEY,
          senderId: env.SMS_SENDER_ID,
        },
      }
    : {}),
  ...(env.RESEND_API_KEY && env.EMAIL_FROM
    ? { resend: { apiKey: env.RESEND_API_KEY, fromEmail: env.EMAIL_FROM } }
    : {}),
  ...(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD
    ? {
        smtp: {
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          user: env.SMTP_USER,
          password: env.SMTP_PASSWORD,
          fromEmail: env.SMTP_FROM_EMAIL,
        },
      }
    : {}),
};

const notificationsService = createNotificationsService({
  prisma,
  logger,
  drivers,
  maxRetries: env.NOTIFICATION_MAX_RETRIES,
  retryBaseMs: env.NOTIFICATION_RETRY_BASE_MS,
  businessDrivers: businessDriversFor(),
});

/** A business's own WhatsApp or SMS account, when it has connected one. */
function businessDriversFor() {
  const key = resolveIntegrationKey(env.INTEGRATIONS_ENCRYPTION_KEY, env.NODE_ENV);
  if (!key) return undefined;
  return (businessId: string, channel: Parameters<typeof businessMessagingConfig>[3]) =>
    businessMessagingConfig(prisma, key, businessId, channel);
}

export const dispatchNotification = notificationsService.dispatchNotification;
export const resolveDriver = notificationsService.resolveDriver;

/** The business's own WhatsApp or SMS account when it has one, otherwise the platform's. */
export async function driverForBusiness(businessId: string, channel: "WHATSAPP" | "SMS" | "EMAIL") {
  if (channel !== "EMAIL") {
    const lookup = businessDriversFor();
    const own = lookup ? await lookup(businessId, channel) : null;
    if (own) return resolveBusinessDriver(channel, own, logger);
  }
  return notificationsService.resolveDriver(channel);
}
