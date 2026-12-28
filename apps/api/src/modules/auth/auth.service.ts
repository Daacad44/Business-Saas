import { addEmployeeRecord } from "../employees/index.js";
import { InvitationStatus } from "@prisma/client";
import type { Request, Response } from "express";
import {
  acceptInvitationSchema,
  loginSchema,
  registerSchema,
  switchBusinessSchema,
  updateProfileSchema,
} from "@daljir/validation";
import { writeAudit } from "../../lib/audit.js";
import {
  ACCESS_COOKIE,
  BUSINESS_COOKIE,
  REFRESH_COOKIE,
  clearAuthCookies,
  clearBusinessCookie,
  setAuthCookies,
  setBusinessCookie,
} from "../../lib/cookies.js";
import { env } from "../../lib/env.js";
import { AppError, badRequest, conflict, forbidden, unauthorized } from "../../lib/errors.js";
import { hashPassword, verifyPassword } from "../../lib/password.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";
import { createRefreshToken, hashToken, refreshExpiry, signAccessToken } from "../../lib/tokens.js";
import { clientIp } from "../../lib/business-setup.js";
import { assertWithinPlan } from "../subscriptions/index.js";
import { toSessionPayload } from "./auth.presenter.js";

export async function issueSession(userId: string, req: Request, res: Response, businessId?: string | null) {
  const refreshToken = createRefreshToken();
  const session = await prisma.session.create({
    data: {
      userId,
      refreshTokenHash: hashToken(refreshToken),
      userAgent: req.get("user-agent") ?? null,
      ipAddress: clientIp(req.ip),
      expiresAt: refreshExpiry(),
    },
  });

  const accessToken = await signAccessToken({ sub: userId, sid: session.id });
  setAuthCookies(res, {
    accessToken,
    refreshToken,
    refreshExpiresAt: session.expiresAt,
  });

  // The cookie always matches what the session reports as current, so signing in
  // on a shared device cannot inherit the previous person's business.
  const payload = await toSessionPayload(userId, businessId);
  if (payload.currentMembership) {
    setBusinessCookie(res, payload.currentMembership.businessId);
  } else {
    clearBusinessCookie(res);
  }
  return payload;
}

export async function register(req: Request, res: Response) {
  const input = registerSchema.parse(req.body);

  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    throw conflict("An account with this email already exists");
  }

  const passwordHash = await hashPassword(input.password);
  const invitation = input.invitationToken
    ? await prisma.invitation.findUnique({
        where: { tokenHash: hashToken(input.invitationToken) },
      })
    : null;

  if (input.invitationToken && (!invitation || invitation.status !== InvitationStatus.PENDING)) {
    throw badRequest("Invitation is invalid or already used");
  }
  if (invitation && invitation.expiresAt < new Date()) {
    throw badRequest("Invitation has expired");
  }
  if (invitation && invitation.email !== input.email) {
    throw badRequest("Invitation email does not match");
  }

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email: input.email,
        fullName: input.fullName,
        phone: input.phone,
        passwordHash,
        status: "ACTIVE",
      },
    });

    if (invitation) {
      await assertWithinPlan(tx, invitation.businessId, "users");
      const membership = await tx.membership.create({
        data: {
          businessId: invitation.businessId,
          userId: created.id,
          roleId: invitation.roleId,
          status: "ACTIVE",
        },
      });
      await addEmployeeRecord(tx, membership);
      await tx.invitation.update({
        where: { id: invitation.id },
        data: { status: "ACCEPTED", acceptedAt: new Date() },
      });
    }

    await writeAudit(
      {
        userId: created.id,
        businessId: invitation?.businessId ?? null,
        action: invitation ? "auth.register_invite" : "auth.register",
        entityType: "User",
        entityId: created.id,
        ipAddress: clientIp(req.ip),
      },
      tx,
    );

    return created;
  });

  const payload = await issueSession(user.id, req, res, invitation?.businessId ?? null);
  return sendData(res, payload, 201);
}

export async function login(req: Request, res: Response) {
  const input = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user || !(await verifyPassword(user.passwordHash, input.password))) {
    throw unauthorized("Invalid email or password");
  }
  if (user.status !== "ACTIVE") {
    throw forbidden("Account is disabled");
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });
  await writeAudit({
    userId: user.id,
    action: "auth.login",
    entityType: "User",
    entityId: user.id,
    ipAddress: clientIp(req.ip),
  });

  const payload = await issueSession(user.id, req, res);
  return sendData(res, payload);
}

export async function logout(req: Request, res: Response) {
  const refresh = req.cookies?.[REFRESH_COOKIE] as string | undefined;
  if (refresh) {
    await prisma.session.updateMany({
      where: { refreshTokenHash: hashToken(refresh), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  if (req.auth?.sessionId) {
    await prisma.session.updateMany({
      where: { id: req.auth.sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  clearAuthCookies(res);
  clearBusinessCookie(res);
  return sendData(res, { ok: true });
}

export async function refresh(req: Request, res: Response) {
  const refreshToken = req.cookies?.[REFRESH_COOKIE] as string | undefined;
  if (!refreshToken) {
    throw unauthorized("Missing refresh token");
  }

  const session = await prisma.session.findUnique({
    where: { refreshTokenHash: hashToken(refreshToken) },
    include: { user: { select: { status: true } } },
  });
  if (!session || session.revokedAt || session.expiresAt < new Date() || session.user.status !== "ACTIVE") {
    clearAuthCookies(res);
    throw unauthorized("Refresh token is invalid");
  }

  const nextRefresh = createRefreshToken();
  const expiresAt = refreshExpiry();
  // Conditional on the old hash, so one refresh token can be exchanged only once.
  const rotated = await prisma.session.updateMany({
    where: { id: session.id, refreshTokenHash: session.refreshTokenHash, revokedAt: null },
    data: {
      refreshTokenHash: hashToken(nextRefresh),
      expiresAt,
    },
  });
  if (rotated.count === 0) {
    throw unauthorized("Refresh token was already used");
  }

  const accessToken = await signAccessToken({ sub: session.userId, sid: session.id });
  setAuthCookies(res, {
    accessToken,
    refreshToken: nextRefresh,
    refreshExpiresAt: expiresAt,
  });

  const businessId = (req.cookies?.[BUSINESS_COOKIE] as string | undefined) ?? null;
  return sendData(res, await toSessionPayload(session.userId, businessId));
}

export async function me(req: Request, res: Response) {
  if (!req.auth) {
    throw unauthorized();
  }
  const businessId = (req.cookies?.[BUSINESS_COOKIE] as string | undefined) ?? null;
  return sendData(res, await toSessionPayload(req.auth.userId, businessId));
}

/** A person changes their own name or phone. */
export async function updateMe(req: Request, res: Response) {
  if (!req.auth) {
    throw unauthorized();
  }
  const input = updateProfileSchema.parse(req.body);
  const before = await prisma.user.findUniqueOrThrow({
    where: { id: req.auth.userId },
    select: { fullName: true, phone: true },
  });
  await prisma.user.update({
    where: { id: req.auth.userId },
    data: {
      ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
    },
  });
  await writeAudit({
    userId: req.auth.userId,
    action: "user.profile_updated",
    entityType: "User",
    entityId: req.auth.userId,
    before,
    after: {
      fullName: input.fullName ?? before.fullName,
      phone: input.phone === undefined ? before.phone : input.phone,
    },
    ipAddress: clientIp(req.ip),
  });
  const businessId = (req.cookies?.[BUSINESS_COOKIE] as string | undefined) ?? null;
  return sendData(res, await toSessionPayload(req.auth.userId, businessId));
}

export async function switchBusiness(req: Request, res: Response) {
  if (!req.auth) {
    throw unauthorized();
  }
  const { businessId } = switchBusinessSchema.parse(req.body);
  const membership = await prisma.membership.findFirst({
    where: { userId: req.auth.userId, businessId, status: "ACTIVE" },
    include: { business: true },
  });
  if (!membership) {
    throw forbidden("You are not a member of this business");
  }
  if (membership.business.status === "SUSPENDED") {
    throw new AppError(403, "BUSINESS_SUSPENDED", "This business is suspended and cannot be switched into");
  }
  await prisma.userPreference.upsert({
    where: { userId: req.auth.userId },
    create: { userId: req.auth.userId, lastActiveTenant: businessId },
    update: { lastActiveTenant: businessId },
  });
  setBusinessCookie(res, businessId);
  return sendData(res, await toSessionPayload(req.auth.userId, businessId));
}

export async function acceptInvitation(req: Request, res: Response) {
  if (!req.auth) {
    throw unauthorized();
  }
  const input = acceptInvitationSchema.parse(req.body);
  const businessId = await acceptInvitationFor(
    { userId: req.auth.userId, email: req.auth.user.email },
    input.token,
    clientIp(req.ip),
  );
  setBusinessCookie(res, businessId);
  return sendData(res, await toSessionPayload(req.auth.userId, businessId));
}

/** Joins a signed-in person to the business that invited them; returns that business. */
export async function acceptInvitationFor(
  person: { userId: string; email: string },
  token: string,
  ipAddress: string | null,
): Promise<string> {
  const invitation = await prisma.invitation.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  if (!invitation || invitation.status !== "PENDING" || invitation.expiresAt < new Date()) {
    throw badRequest("Invitation is invalid or expired");
  }
  if (invitation.email !== person.email) {
    throw forbidden("This invitation was sent to a different email");
  }

  await prisma.$transaction(async (tx) => {
    await assertWithinPlan(tx, invitation.businessId, "users");
    await tx.membership.upsert({
      where: {
        businessId_userId: { businessId: invitation.businessId, userId: person.userId },
      },
      update: { roleId: invitation.roleId, status: "ACTIVE" },
      create: {
        businessId: invitation.businessId,
        userId: person.userId,
        roleId: invitation.roleId,
        status: "ACTIVE",
      },
    });
    await tx.invitation.update({
      where: { id: invitation.id },
      data: { status: "ACCEPTED", acceptedAt: new Date() },
    });
    await writeAudit(
      {
        businessId: invitation.businessId,
        userId: person.userId,
        action: "invitation.accept",
        entityType: "Invitation",
        entityId: invitation.id,
        ipAddress,
      },
      tx,
    );
  });
  return invitation.businessId;
}

export function cookieNames() {
  return { ACCESS_COOKIE, REFRESH_COOKIE, BUSINESS_COOKIE, ttl: env.JWT_ACCESS_TTL };
}
