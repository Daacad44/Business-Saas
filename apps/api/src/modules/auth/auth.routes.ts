import { Router } from "express";
import { asyncHandler } from "../../lib/async.js";
import { requireAuth } from "../../middleware/auth.js";
import { authRateLimit, passwordResetRateLimit } from "../../middleware/rate-limit.js";
import * as authService from "./auth.service.js";
import { forgotPassword, resetPassword } from "./password-reset.service.js";
import { listOwnSessions, revokeOwnSession } from "./sessions.service.js";
import { googleCallback, googleEnabled, startGoogle } from "./google.service.js";
import { emailEnabled } from "./password-reset.service.js";
import { sendData } from "../../lib/response.js";

export const authRouter = Router();

authRouter.post("/register", authRateLimit, asyncHandler(authService.register));
authRouter.post("/login", authRateLimit, asyncHandler(authService.login));
authRouter.post("/refresh", asyncHandler(authService.refresh));
authRouter.get("/providers", (_req, res) => sendData(res, { google: googleEnabled(), passwordReset: emailEnabled() }));
authRouter.get("/google/start", authRateLimit, asyncHandler(startGoogle));
authRouter.get("/google/callback", authRateLimit, asyncHandler(googleCallback));
authRouter.post("/logout", asyncHandler(authService.logout));
authRouter.post("/password/forgot", passwordResetRateLimit, asyncHandler(forgotPassword));
authRouter.post("/password/reset", authRateLimit, asyncHandler(resetPassword));
authRouter.get("/sessions", requireAuth, asyncHandler(listOwnSessions));
authRouter.delete("/sessions/:id", requireAuth, asyncHandler(revokeOwnSession));
authRouter.get("/me", requireAuth, asyncHandler(authService.me));
authRouter.patch("/me", requireAuth, asyncHandler(authService.updateMe));
authRouter.post("/switch-business", requireAuth, asyncHandler(authService.switchBusiness));
authRouter.post("/invitations/accept", requireAuth, asyncHandler(authService.acceptInvitation));
