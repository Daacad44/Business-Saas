import type { PermissionKey } from "@daljir/types";
import type { Prisma } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";
import { BUSINESS_COOKIE, setBusinessCookie } from "../lib/cookies.js";
import { scopeFromAssignments } from "../lib/access-scope.js";
import { AppError, forbidden, unauthorized } from "../lib/errors.js";
import { activeModules, moduleForRoute } from "../lib/modules.js";
import { prisma } from "../lib/prisma.js";
import { requestContext } from "../lib/request-context.js";
import { subscriptionAccess } from "../modules/subscriptions/domain/subscription-policy.js";

/** What a request needs to load about a membership to act in its business. */
export const tenantMembershipInclude = {
  role: {
    include: { permissions: { include: { permission: true } } },
  },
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
} satisfies Prisma.MembershipInclude;

export type TenantMembership = Prisma.MembershipGetPayload<{ include: typeof tenantMembershipInclude }>;

/**
 * Permissions, modules and branch/warehouse scope for one membership. The same rules
 * apply whether the person is on the web or writing on WhatsApp.
 */
export function tenantContextFor(membership: TenantMembership) {
  const permissions = membership.role.permissions.map((item) => item.permission.key as PermissionKey);
  const subscription = membership.business.subscriptions[0];
  const modules = activeModules(
    membership.business.settings?.enabledModules ?? [],
    subscription?.plan.entitlements.map((row) => row.feature) ?? [],
  );
  const readOnly = !subscription || subscriptionAccess(subscription, new Date()) === "READ_ONLY";
  const unrestricted =
    membership.role.slug === "owner" || membership.role.slug === "admin" || permissions.includes("settings.manage");
  const scope = scopeFromAssignments(unrestricted, membership.employee?.assignments);
  return {
    tenant: { businessId: membership.businessId, membership, permissions, modules, scope },
    readOnly,
  };
}

export async function requireTenant(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.auth) {
      throw unauthorized();
    }

    const memberships = await prisma.membership.findMany({
      where: { userId: req.auth.userId, status: "ACTIVE" },
      include: tenantMembershipInclude,
    });

    if (memberships.length === 0) {
      throw forbidden("Complete onboarding to access a business");
    }

    const requestedId = (req.cookies?.[BUSINESS_COOKIE] as string | undefined) ?? memberships[0]?.businessId;
    const membership = memberships.find((item) => item.businessId === requestedId) ?? memberships[0];

    if (!membership) {
      throw forbidden("No active business membership");
    }

    // Deliberate exception to the platform's 404-not-403 convention: the caller
    // legitimately knows this business exists (they are a member of it), so a 403
    // with a machine-readable code lets the frontend show a dedicated "business
    // suspended" screen instead of a generic permission error. This does not leak
    // the existence of any OTHER tenant's resources — it only ever fires for a
    // business the caller already has an active membership in.
    if (membership.business.status === "SUSPENDED") {
      throw new AppError(
        403,
        "BUSINESS_SUSPENDED",
        "This business has been suspended by the platform. Contact support for details.",
      );
    }

    if (requestedId !== membership.businessId) {
      setBusinessCookie(res, membership.businessId);
    }

    const { tenant, readOnly } = tenantContextFor(membership);
    const requiredModule = moduleForRoute(req.baseUrl);
    if (requiredModule && !tenant.modules.includes(requiredModule)) {
      throw new AppError(403, "MODULE_DISABLED", `The ${requiredModule} module is not enabled for this business`);
    }
    if (readOnly && req.method !== "GET") {
      throw new AppError(
        402,
        "SUBSCRIPTION_INACTIVE",
        "The subscription has ended. Your data can still be viewed; renew to make changes.",
      );
    }

    const context = requestContext();
    if (context) context.scope = tenant.scope;

    req.tenant = tenant;
    next();
  } catch (error) {
    next(error);
  }
}

/** Passes when the member holds at least ONE of `keys`. */
export function requireAnyPermission(...keys: PermissionKey[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    next(keys.some((key) => req.tenant?.permissions.includes(key)) ? undefined : forbidden());
  };
}

export function requirePermission(...keys: PermissionKey[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.tenant) {
      next(forbidden());
      return;
    }
    const allowed = keys.every((key) => req.tenant?.permissions.includes(key));
    if (!allowed) {
      next(forbidden());
      return;
    }
    next();
  };
}
