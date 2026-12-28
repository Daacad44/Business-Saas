import { z } from "zod";
import { logger } from "../../lib/logger.js";

/** Hosting panels often submit an unused variable as "" — that means "not set", not "invalid". */
function withoutBlanks(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(source).filter(([, value]) => value?.trim())) as NodeJS.ProcessEnv;
}

/**
 * Optional notification-provider configuration.
 *
 * Every variable here is OPTIONAL. The application MUST boot and the
 * notification module MUST function (via the logging no-op driver) when
 * none of these are set — this is required for local dev and CI.
 *
 * This mirrors the conventions in `apps/api/src/lib/env.ts` (zod schema,
 * `.env` loaded via dotenv elsewhere in the process) without modifying that
 * shared file, since it is outside this module's ownership.
 */
const notificationEnvSchema = z.object({
  WHATSAPP_API_URL: z.string().url().optional(),
  WHATSAPP_API_TOKEN: z.string().min(1).optional(),
  WHATSAPP_FROM_PHONE_ID: z.string().min(1).optional(),

  SMS_API_URL: z.string().url().optional(),
  SMS_API_KEY: z.string().min(1).optional(),
  SMS_SENDER_ID: z.string().min(1).optional(),

  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().optional(),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  SMTP_FROM_EMAIL: z.string().email().optional(),

  /** Email through Resend's API (preferred over SMTP when set). */
  RESEND_API_KEY: z.string().min(1).optional(),
  /** Sender for Resend, on a verified domain: "Daljir One <no-reply@daljirone.com>". */
  EMAIL_FROM: z.string().min(3).optional(),

  NOTIFICATION_MAX_RETRIES: z.coerce.number().int().positive().default(3),
});

const parsed = notificationEnvSchema.safeParse(withoutBlanks(process.env));
if (!parsed.success) {
  // Names only, never values: some of these are credentials.
  logger.error("Invalid notification settings; no message provider will be used", {
    variables: parsed.error.issues.map((issue) => issue.path.join(".")),
  });
}

export const notificationEnv = parsed.success ? parsed.data : notificationEnvSchema.parse({});
