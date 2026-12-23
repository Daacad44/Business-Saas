import type { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma.js";
import type { LimitedResource } from "../domain/subscription-policy.js";

type Db = Prisma.TransactionClient | typeof prisma;

export function findCurrentSubscription(db: Db, businessId: string) {
  return db.subscription.findFirst({
    where: { businessId, endedAt: null },
    orderBy: { startedAt: "desc" },
    include: { plan: { include: { entitlements: true } } },
  });
}

export function listSubscriptionHistory(businessId: string) {
  return prisma.subscription.findMany({
    where: { businessId },
    orderBy: { startedAt: "desc" },
    include: { plan: { select: { code: true, name: true } } },
  });
}

/** Serializes plan changes and limit checks for one tenant. */
export async function lockTenant(tx: Prisma.TransactionClient, businessId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`tenant:${businessId}`}, 0))`;
}

export function countResource(db: Db, businessId: string, resource: LimitedResource): Promise<number> {
  switch (resource) {
    case "users":
      return db.membership.count({ where: { businessId, status: "ACTIVE" } });
    case "branches":
      return db.branch.count({ where: { businessId, status: "ACTIVE" } });
    case "warehouses":
      return db.warehouse.count({ where: { businessId, status: "ACTIVE" } });
    case "products":
      return db.product.count({ where: { businessId, status: "ACTIVE" } });
  }
}
