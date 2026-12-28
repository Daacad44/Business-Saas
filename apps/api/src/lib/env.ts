import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../../../.env") });
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

/** Hosting panels often submit an unused variable as "": that means "not set". */
function blankIsUnset<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? undefined : value), schema);
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().default(4000),
    WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
    ADMIN_ORIGIN: z.string().url().default("http://localhost:3001"),
    API_ORIGIN: z.string().url().default("http://localhost:4000"),
    DATABASE_URL: z.string().min(1),
    DATABASE_URL_DIRECT: z.string().min(1),
    REDIS_URL: z.string().default("redis://localhost:6379"),
    JWT_ACCESS_SECRET: z.string().min(16),
    JWT_ACCESS_TTL: z.string().default("15m"),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(7),
    COOKIE_DOMAIN: z.string().optional().default(""),
    COOKIE_SECURE: z
      .string()
      .optional()
      .transform((value) => value === "true"),
    INVITATION_TTL_DAYS: z.coerce.number().default(7),
    /** Reverse proxies whose X-Forwarded-For entry is trusted. The Next.js rewrite adds none. See .env.example. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
    /** Failed sign-in / sign-up attempts allowed per client IP every 15 minutes. */
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
    /** 32 bytes, base64: encrypts integration secrets. Required in production for integrations to work. */
    INTEGRATIONS_ENCRYPTION_KEY: z.string().min(1).optional(),
    /** Lets webhooks call http:// and private addresses. Only for local development and tests. */
    WEBHOOKS_ALLOW_PRIVATE: z
      .string()
      .optional()
      .transform((value) => value === "true"),
    /** Requests allowed per API key per minute on the external API. */
    API_KEY_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(120),
    /** Sign in with Google (Google Cloud console → OAuth client, type "Web application"). Both or neither. */
    GOOGLE_CLIENT_ID: blankIsUnset(z.string().min(1).optional()),
    GOOGLE_CLIENT_SECRET: blankIsUnset(z.string().min(1).optional()),
    /** Defaults to WEB_ORIGIN + /api/v1/auth/google/callback; must match the client's redirect URI exactly. */
    GOOGLE_REDIRECT_URI: blankIsUnset(z.string().url().optional()),
    /** Claude API key for the AI assistant. Without it the assistant answers with its built-in rules. */
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    ANTHROPIC_API_URL: z.string().url().default("https://api.anthropic.com/v1/messages"),
    AI_MODEL: z.string().min(1).default("claude-sonnet-5-6"),
    /** Questions one person may ask the assistant per day. */
    AI_DAILY_MESSAGE_LIMIT: z.coerce.number().int().positive().default(200),
  })
  .refine((value) => value.NODE_ENV !== "production" || !value.JWT_ACCESS_SECRET.startsWith("replace-with"), {
    message: "JWT_ACCESS_SECRET still has the placeholder value from .env.example",
    path: ["JWT_ACCESS_SECRET"],
  });

export const env = envSchema.parse(process.env);
export const isProd = env.NODE_ENV === "production";

/** Links in emails and the Google redirect use WEB_ORIGIN, so a production default of localhost breaks them. */
export const webOriginIsLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(env.WEB_ORIGIN);
