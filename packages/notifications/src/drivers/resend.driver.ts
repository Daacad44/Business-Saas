import type { NotificationsLogger } from "../logger.js";
import { maskRecipient } from "../mask.js";
import type { ChannelSendInput, ChannelSendResult, NotificationChannelDriver } from "./types.js";

export type ResendDriverConfig = {
  apiKey: string;
  /** A sender on a domain verified in Resend, e.g. "Daljir One <no-reply@daljirone.com>". */
  fromEmail: string;
  apiUrl?: string;
};

/**
 * Email through Resend's HTTPS API. Unlike SMTP it needs no open mail port on the server,
 * which some hosting providers block.
 */
export function createResendDriver(config: ResendDriverConfig, logger: NotificationsLogger): NotificationChannelDriver {
  return {
    channel: "EMAIL",
    provider: "resend",
    async send(input: ChannelSendInput): Promise<ChannelSendResult> {
      try {
        const response = await fetch(config.apiUrl ?? "https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: config.fromEmail,
            to: [input.to],
            subject: input.subject ?? "Notification",
            text: input.content,
            ...(input.html ? { html: input.html } : {}),
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) {
          logger.error("Email send failed", {
            businessId: input.businessId,
            recipient: maskRecipient(input.to),
            status: response.status,
          });
          return { status: "FAILED", provider: "resend", errorMessage: `Email provider answered ${response.status}` };
        }
        const body = (await response.json().catch(() => ({}))) as { id?: unknown };
        return { status: "SENT", provider: "resend", providerMessageId: typeof body.id === "string" ? body.id : null };
      } catch (error) {
        logger.error("Email send failed", {
          businessId: input.businessId,
          recipient: maskRecipient(input.to),
          error: error instanceof Error ? error.message : "unknown error",
        });
        return { status: "FAILED", provider: "resend", errorMessage: "Email provider request failed" };
      }
    },
  };
}
