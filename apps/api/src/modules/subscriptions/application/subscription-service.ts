import { DEFAULT_PLAN_CODE } from "@daljir/database";
import type { Prisma } from "@prisma/client";
import { AppError, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { LIMITED_RESOURCES, type LimitedResource } from "../domain/subscription-policy.js";
import { countResource, findCurrentSubscription, lockTenant } from "../infrastructure/subscription-repository.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export type PlanChange = {
  businessId: string;
  planCode?: string;
  startTrial?: boolean;
  currentPeriodEnd?: Date;
  reason: string;
};

/** Ends the current subscription and starts the next one; the old row stays as history. */
export async function changePlan(tx: Prisma.TransactionClient, change: PlanChange) {
  await lockTenant(tx, change.businessId);
  const plan = await tx.subscriptionPlan.findUnique({ where: { code: change.planCode ?? DEFAULT_PLAN_CODE } });
  if (!plan || !plan.isActive) {
    throw notFound("Subscription plan not found");
  }
  const now = new Date();
  await tx.subscription.updateMany({ where: { businessId: change.businessId, endedAt: null }, data: { endedAt: now } });

  const trial = Boolean(change.startTrial && plan.trialDays > 0);
  const trialEndsAt = trial ? new Date(now.getTime() + plan.trialDays * DAY_MS) : null;
  const paidUntil = trialEndsAt ?? change.currentPeriodEnd ?? null;
  return tx.subscription.create({
    data: {
      businessId: change.businessId,
      planId: plan.id,
      status: trial ? "TRIALING" : "ACTIVE",
      startedAt: now,
      trialEndsAt,
      currentPeriodEnd: paidUntil,
      graceEndsAt: paidUntil ? new Date(paidUntil.getTime() + plan.graceDays * DAY_MS) : null,
      changeReason: change.reason,
    },
    include: { plan: true },
  });
}

/**
 * Throws 402 when one more of `resource` would exceed the plan. Call it inside
 * the transaction that creates the record: the tenant lock stops two requests
 * from both taking the last free place.
 */
/** Refuses when adding `adding` more of a resource would pass the plan's limit (one by default). */
export async function assertWithinPlan(
  tx: Prisma.TransactionClient,
  businessId: string,
  resource: LimitedResource,
  adding = 1,
) {
  const subscription = await findCurrentSubscription(tx, businessId);
  const limit = subscription?.plan[LIMITED_RESOURCES[resource]] ?? null;
  if (limit === null) return;
  await lockTenant(tx, businessId);
  if ((await countResource(tx, businessId, resource)) + adding > limit) {
    throw new AppError(402, "PLAN_LIMIT_REACHED", `Your plan allows up to ${limit} ${resource}`, { resource, limit });
  }
}

export async function getUsage(businessId: string) {
  const resources = Object.keys(LIMITED_RESOURCES) as LimitedResource[];
  const counts = await Promise.all(resources.map((resource) => countResource(prisma, businessId, resource)));
  return Object.fromEntries(resources.map((resource, index) => [resource, counts[index]]));
}
