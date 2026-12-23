import { randomBytes } from "node:crypto";
import { forgotPasswordSchema, resetPasswordSchema } from "@daljir/validation";
import type { Request, Response } from "express";
import { writeAudit } from "../../lib/audit.js";
import { clientIp } from "../../lib/business-setup.js";
import { env } from "../../lib/env.js";
import { badRequest } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { hashPassword } from "../../lib/password.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";
import { hashToken } from "../../lib/tokens.js";
import { resolveDriver } from "../notifications/service.js";

const TOKEN_TTL_MS = 30 * 60 * 1000;

/** Always answers the same way, so it cannot be used to find out who has an account. */
export async function forgotPassword(req: Request, res: Response) {
  const { email } = forgotPasswordSchema.parse(req.body);
  void sendResetLink(email, clientIp(req.ip));
  return sendData(res, { ok: true }, 202);
}

async function sendResetLink(email: string, ipAddress: string | null): Promise<void> {
  try {
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || user.status !== "ACTIVE") return;
    const driver = resolveDriver("EMAIL");
    if (driver.provider === "noop") {
      logger.error("Password reset requested but no email provider is configured (SMTP_*)");
      return;
    }
    const token = randomBytes(32).toString("base64url");
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + TOKEN_TTL_MS) },
    });
    await driver.send({
      businessId: "platform",
      to: email,
      subject: "Daljir One: reset your password / beddel furahaaga",
      content: `Open this link within 30 minutes to choose a new password.\nFur linkigan 30 daqiiqo gudahood si aad u doorato furaha cusub.\n\n${env.WEB_ORIGIN}/reset-password?token=${token}\n\nIf you did not ask for this, ignore this email.`,
    });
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
