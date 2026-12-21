import type { Request, Response } from "express";
import { writeAudit } from "../../lib/audit.js";
import { clientIp } from "../../lib/business-setup.js";
import { notFound, unauthorized } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";

export async function listOwnSessions(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const { userId, sessionId } = req.auth;
  const sessions = await prisma.session.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { id: true, userAgent: true, ipAddress: true, createdAt: true, expiresAt: true },
  });
  return sendData(
    res,
    sessions.map((session) => ({ ...session, current: session.id === sessionId })),
  );
}

export async function revokeOwnSession(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const id = req.params.id as string;
  const revoked = await prisma.session.updateMany({
    where: { id, userId: req.auth.userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (revoked.count === 0) throw notFound("Session not found");
  await writeAudit({
    userId: req.auth.userId,
    action: "auth.session_revoked",
    entityType: "Session",
    entityId: id,
    ipAddress: clientIp(req.ip),
  });
  return sendData(res, { ok: true });
}
