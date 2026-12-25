import { safeEqual, sha256Hex } from "@daljir/database";
import type { PermissionKey } from "@daljir/types";
import type { NextFunction, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { scopeFromAssignments } from "../../../lib/access-scope.js";
import { env } from "../../../lib/env.js";
import { AppError, forbidden, unauthorized } from "../../../lib/errors.js";
import { activeModules } from "../../../lib/modules.js";
import { prisma } from "../../../lib/prisma.js";
import { requestContext } from "../../../lib/request-context.js";
import { subscriptionAccess } from "../../subscriptions/domain/subscription-policy.js";

const KEY_PATTERN = /^dj_([A-Za-z0-9]{8})_([A-Za-z0-9_-]{20,})$/;

/**
 * Authenticates `Authorization: Bearer dj_<prefix>_<secret>`. The key acts
 * as its creator, limited to the key's scopes AND the creator's current
 * permissions and branch assignments, so a key never outlives or outranks
 * the person who made it.
 */
export async function requireApiKey(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.get("authorization") ?? "";
    const raw = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const match = KEY_PATTERN.exec(raw);
    if (!match) throw unauthorized("Send an API key as: Authorization: Bearer dj_…");
    const key = await prisma.apiKey.findUnique({ where: { prefix: match[1] } });
    if (!key || !safeEqual(sha256Hex(raw), key.keyHash)) throw unauthorized("Unknown API key");
    if (key.revokedAt) throw unauthorized("This API key has been revoked");
    if (key.expiresAt && key.expiresAt < new Date()) throw unauthorized("This API key has expired");

    const membership = await prisma.membership.findUnique({
      where: { businessId_userId: { businessId: key.businessId, userId: key.createdById } },
      include: {
        user: true,
        role: { include: { permissions: { include: { permission: true } } } },
        employee: {
          select: {
            assignments: {
              select: {
                branchId: true,
                warehouseId: true,
                branch: { select: { warehouses: { select: { id: true } } } },
                warehouse: { select: { branchId: true } },
              },
            },
          },
        },
        business: {
          include: {
            settings: { select: { enabledModules: true } },
            subscriptions: {
              where: { endedAt: null },
              orderBy: { startedAt: "desc" },
              take: 1,
              include: { plan: { include: { entitlements: true } } },
            },
          },
        },
      },
    });
    if (!membership || membership.status !== "ACTIVE" || membership.user.status !== "ACTIVE") {
      throw unauthorized("The person who created this key no longer has access");
    }
    if (membership.business.status === "SUSPENDED") {
      throw new AppError(403, "BUSINESS_SUSPENDED", "This business has been suspended by the platform");
    }
    const subscription = membership.business.subscriptions[0];
    if (!subscription || (subscriptionAccess(subscription, new Date()) === "READ_ONLY" && req.method !== "GET")) {
      throw new AppError(402, "SUBSCRIPTION_INACTIVE", "The subscription has ended; the API is read-only");
    }

    const held = membership.role.permissions.map((row) => row.permission.key as PermissionKey);
    const permissions = held.filter((permission) => key.scopes.includes(permission));
    const unrestricted =
      membership.role.slug === "owner" || membership.role.slug === "admin" || held.includes("settings.manage");
    const scope = scopeFromAssignments(unrestricted, membership.employee?.assignments);
    const context = requestContext();
    if (context) {
      context.scope = scope;
      context.apiKeyId = key.id;
    }

    req.auth = { userId: key.createdById, sessionId: `api-key:${key.id}`, user: membership.user };
    req.tenant = {
      businessId: key.businessId,
      membership,
      permissions,
      modules: activeModules(
        membership.business.settings?.enabledModules ?? [],
        subscription.plan.entitlements.map((row) => row.feature),
      ),
      scope,
    };
    req.apiKey = { id: key.id, name: key.name, prefix: key.prefix, scopes: key.scopes };

    // Usage: every request counts; the time is written at most once a minute.
    const stale = !key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000;
    await prisma.apiKey.update({
      where: { id: key.id },
      data: { requestCount: { increment: 1 }, ...(stale ? { lastUsedAt: new Date() } : {}) },
    });
    next();
  } catch (error) {
    next(error);
  }
}

/** Requests per key per minute. Keyed by the key prefix, so one client cannot starve another. */
export const apiKeyRateLimit = rateLimit({
  windowMs: 60_000,
  max: env.NODE_ENV === "test" ? 10_000 : env.API_KEY_RATE_LIMIT_PER_MINUTE,
  keyGenerator: (req) => KEY_PATTERN.exec((req.get("authorization") ?? "").slice(7).trim())?.[1] ?? req.ip ?? "anon",
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: { code: "RATE_LIMITED", message: "Too many requests for this API key" } },
});

/** The key must carry this scope (and its creator must still hold it). */
export function requireScope(scope: PermissionKey) {
  return (req: Request, _res: Response, next: NextFunction) => {
    next(req.tenant?.permissions.includes(scope) ? undefined : forbidden(`This API key needs the ${scope} scope`));
  };
}
