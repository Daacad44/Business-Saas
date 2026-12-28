import { randomBytes } from "node:crypto";
import { forgotPasswordSchema, resetPasswordSchema } from "@daljir/validation";
import type { Request, Response } from "express";
import { writeAudit } from "../../lib/audit.js";
import { clientIp } from "../../lib/business-setup.js";
import { env } from "../../lib/env.js";
import { AppError, badRequest } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { hashPassword } from "../../lib/password.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";
import { hashToken } from "../../lib/tokens.js";
import { resolveDriver } from "../notifications/service.js";

const TOKEN_TTL_MS = 30 * 60 * 1000;

/** Whether the platform can send email at all (Resend or SMTP is configured). */
export function emailEnabled(): boolean {
  return resolveDriver("EMAIL").provider !== "noop";
}

/**
 * Answers the same way whether or not the address has an account, so it cannot be used
 * to find out who does. When the platform has no email provider it says so plainly,
 * instead of pretending a link was sent.
 */
export async function forgotPassword(req: Request, res: Response) {
  const { email } = forgotPasswordSchema.parse(req.body);
  if (!emailEnabled()) {
    logger.error("Password reset requested but no email provider is configured (RESEND_API_KEY or SMTP_*)");
    throw new AppError(
      503,
      "EMAIL_NOT_CONFIGURED",
      "Password reset by email is not available yet. Please contact Daljir One support.",
    );
  }
  void sendResetLink(email, clientIp(req.ip));
  return sendData(res, { ok: true }, 202);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** A plain, bilingual email that works in every mail app. */
function resetEmail(name: string, link: string) {
  const text = [
    `Hi ${name},`,
    "",
    "Open this link within 30 minutes to choose a new password:",
    "Fur linkigan 30 daqiiqo gudahood si aad u doorato furaha cusub:",
    "",
    link,
    "",
    "If you did not ask for this, ignore this email. Your password stays the same.",
    "Haddii aadan codsan, iska indho tir emailkan. Furahaagu isma beddelayo.",
  ].join("\n");
  const safeName = escapeHtml(name);
  const safeLink = escapeHtml(link);
  const html = `<!doctype html><html><body style="margin:0;background:#f3f6fb;font-family:Arial,Helvetica,sans-serif;color:#0b1640">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:16px;padding:32px" cellpadding="0" cellspacing="0">
<tr><td style="font-size:22px;font-weight:bold">Daljir <span style="color:#0757f8">One</span></td></tr>
<tr><td style="padding-top:24px;font-size:16px">Hi ${safeName},</td></tr>
<tr><td style="padding-top:12px;font-size:15px;line-height:22px">Open this link within 30 minutes to choose a new password.<br>Fur linkigan 30 daqiiqo gudahood si aad u doorato furaha cusub.</td></tr>
<tr><td style="padding:28px 0"><a href="${safeLink}" style="background:#0757f8;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 28px;border-radius:12px;display:inline-block">Choose a new password / Dooro furaha cusub</a></td></tr>
<tr><td style="font-size:13px;color:#5b6478;line-height:20px">If the button does not work, copy this address into your browser:<br><a href="${safeLink}" style="color:#0757f8;word-break:break-all">${safeLink}</a></td></tr>
<tr><td style="padding-top:24px;font-size:13px;color:#5b6478;line-height:20px">If you did not ask for this, ignore this email. Your password stays the same.<br>Haddii aadan codsan, iska indho tir emailkan. Furahaagu isma beddelayo.</td></tr>
</table></td></tr></table></body></html>`;
  return { text, html };
}

async function sendResetLink(email: string, ipAddress: string | null): Promise<void> {
  try {
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || user.status !== "ACTIVE") return;
    const driver = resolveDriver("EMAIL");
    const token = randomBytes(32).toString("base64url");
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + TOKEN_TTL_MS) },
    });
    const message = resetEmail(user.fullName, `${env.WEB_ORIGIN}/reset-password?token=${token}`);
    const result = await driver.send({
      businessId: "platform",
      to: email,
      subject: "Daljir One: reset your password / beddel furahaaga",
      content: message.text,
      html: message.html,
    });
    if (result.status !== "SENT") {
      logger.error("Password reset email was not sent", { provider: result.provider, error: result.errorMessage });
    }
    await writeAudit({
      userId: user.id,
      action: "auth.password_reset_requested",
      entityType: "User",
      entityId: user.id,
      ipAddress,
    });
  } catch (error) {
    logger.error("Password reset email failed", { error: error instanceof Error ? error.message : "unknown error" });
  }
}

export async function resetPassword(req: Request, res: Response) {
  const input = resetPasswordSchema.parse(req.body);
  const passwordHash = await hashPassword(input.password);
  await prisma.$transaction(async (tx) => {
    const now = new Date();
    const where = { tokenHash: hashToken(input.token), usedAt: null, expiresAt: { gt: now } };
    const token = await tx.passwordResetToken.findFirst({ where });
    const claimed = token ? await tx.passwordResetToken.updateMany({ where, data: { usedAt: now } }) : { count: 0 };
    if (!token || claimed.count === 0) {
      throw badRequest("This reset link is invalid or has expired");
    }
    await tx.user.update({ where: { id: token.userId }, data: { passwordHash } });
    // Whoever knew the old password is signed out everywhere, and older links stop working.
    await tx.session.updateMany({ where: { userId: token.userId, revokedAt: null }, data: { revokedAt: now } });
    await tx.passwordResetToken.updateMany({ where: { userId: token.userId, usedAt: null }, data: { usedAt: now } });
    await writeAudit(
      {
        userId: token.userId,
        action: "auth.password_reset",
        entityType: "User",
        entityId: token.userId,
        ipAddress: clientIp(req.ip),
      },
      tx,
    );
  });
  return sendData(res, { ok: true });
}
