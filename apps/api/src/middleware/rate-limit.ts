import rateLimit from "express-rate-limit";
import { env } from "../lib/env.js";

export const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === "test" ? 1000 : env.AUTH_RATE_LIMIT_MAX,
  // Only failures count, so a shop whose staff share one IP address can all
  // sign in at opening time without locking each other out.
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: "RATE_LIMITED", message: "Too many attempts. Try again later." },
  },
});

/** Every request counts here: each one may send an email. */
export const passwordResetRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: env.NODE_ENV === "test" ? 1000 : 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: "RATE_LIMITED", message: "Too many attempts. Try again later." },
  },
});
