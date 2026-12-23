import type { PermissionKey } from "@daljir/types";
import { activeModules } from "../../lib/modules.js";
import { prisma } from "../../lib/prisma.js";

export async function toSessionPayload(userId: string, businessId?: string | null) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { preference: true } });
  const memberships = await prisma.membership.findMany({
    where: { userId, status: "ACTIVE" },
    include: {
      business: {
        include: {
          settings: { select: { enabledModules: true } },
          subscriptions: { where: { endedAt: null }, take: 1, include: { plan: { include: { entitlements: true } } } },
        },
      },
      role: {
        include: { permissions: { include: { permission: true } } },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  const mapped = memberships.map((membership) => ({
    id: membership.id,
    businessId: membership.businessId,
    businessName: membership.business.name,
    businessStatus: membership.business.status,
    roleId: membership.roleId,
    roleName: membership.role.name,
    roleSlug: membership.role.slug,
    permissions: membership.role.permissions.map((item) => item.permission.key as PermissionKey),
    logoUrl: membership.business.logoUrl,
    modules: activeModules(
      membership.business.settings?.enabledModules ?? [],
      membership.business.subscriptions[0]?.plan.entitlements.map((row) => row.feature) ?? [],
    ),
  }));

  const current =
    mapped.find((item) => item.businessId === businessId) ??
    // Remembered from the last visit. Only a choice among active memberships, never a grant.
    mapped.find((item) => item.businessId === user.preference?.lastActiveTenant) ??
    mapped[0] ??
    null;

  return {
    user: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      status: user.status,
      platformRole: user.platformRole,
    },
    memberships: mapped,
    currentMembership: current,
  };
}
