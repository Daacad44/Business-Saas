import type { NotificationChannel, PrismaClient } from "@prisma/client";
import { decryptSecret, type IntegrationKey } from "./crypto.js";

export type WhatsAppCloudConfig = { phoneNumberId: string; apiVersion?: string };
export type WhatsAppCloudSecrets = { accessToken: string; appSecret?: string; verifyToken?: string };
export type SmsHttpConfig = { apiUrl: string; senderId?: string };
export type SmsHttpSecrets = { apiKey: string };

/** Driver settings in the shape `@daljir/notifications` expects. */
export type BusinessMessagingConfig = {
  whatsapp?: { apiUrl: string; apiToken: string; fromPhoneId?: string };
  sms?: { apiUrl: string; apiKey: string; senderId?: string };
};

/**
 * A business's own WhatsApp or SMS account for one channel, if it has an
 * active one. Messages then go out under the business's own number instead
 * of the platform's.
 */
export async function businessMessagingConfig(
  db: PrismaClient,
  key: IntegrationKey,
  businessId: string,
  channel: NotificationChannel,
): Promise<BusinessMessagingConfig | null> {
  const provider = channel === "WHATSAPP" ? "WHATSAPP_CLOUD" : channel === "SMS" ? "SMS_HTTP" : null;
  if (!provider) return null;
  const account = await db.integrationAccount.findUnique({
    where: { businessId_provider: { businessId, provider } },
  });
  if (!account || account.status !== "ACTIVE") return null;
  if (provider === "WHATSAPP_CLOUD") {
    const config = account.config as unknown as WhatsAppCloudConfig;
    const secrets = decryptSecret<WhatsAppCloudSecrets>(key, account.secretCiphertext);
    return {
      whatsapp: {
        apiUrl: `https://graph.facebook.com/${config.apiVersion ?? "v21.0"}/${config.phoneNumberId}/messages`,
        apiToken: secrets.accessToken,
        fromPhoneId: config.phoneNumberId,
      },
    };
  }
  const config = account.config as unknown as SmsHttpConfig;
  const secrets = decryptSecret<SmsHttpSecrets>(key, account.secretCiphertext);
  return { sms: { apiUrl: config.apiUrl, apiKey: secrets.apiKey, senderId: config.senderId } };
}

/** WhatsApp Cloud delivery states, mapped to ours. */
export function whatsAppDeliveryStatus(status: string) {
  switch (status) {
    case "sent":
      return "SENT" as const;
    case "delivered":
    case "read":
      return "DELIVERED" as const;
    case "failed":
      return "FAILED" as const;
    default:
      return null;
  }
}
