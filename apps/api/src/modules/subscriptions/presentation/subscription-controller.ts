import { changeSubscriptionSchema, subscriptionPlanSchema } from "@daljir/validation";
import type { Request, Response } from "express";
import { writeAudit } from "../../../lib/audit.js";
import { clientIp } from "../../../lib/business-setup.js";
import { forbidden, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { sendData } from "../../../lib/response.js";
import { changePlan, getUsage } from "../application/subscription-service.js";
import { selfServicePlan, subscriptionAccess } from "../domain/subscription-policy.js";
import { findCurrentSubscription, listSubscriptionHistory } from "../infrastructure/subscription-repository.js";

export async function getCurrentSubscription(req: Request, res: Response) {
  if (!req.tenant) throw forbidden();
  const { businessId } = req.tenant;
  const [subscription, usage, history] = await Promise.all([
    findCurrentSubscription(prisma, businessId),
    getUsage(businessId),
    listSubscriptionHistory(businessId),
  ]);
  if (!subscription) throw notFound("This business has no subscription");
  const { plan, ...current } = subscription;
  return sendData(res, {
    ...current,
    access: subscriptionAccess(subscription, new Date()),
    plan: {
      code: plan.code,
      name: plan.name,
      monthlyPrice: plan.monthlyPrice.toFixed(2),
      currency: plan.currency,
      limits: {
        users: plan.maxUsers,
        branches: plan.maxBranches,
        warehouses: plan.maxWarehouses,
        products: plan.maxProducts,
      },
      features: plan.entitlements.map((row) => row.feature),
    },
    usage,
    history,
  });
}

export async function listPlans(_req: Request, res: Response) {
  const plans = await prisma.subscriptionPlan.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: { entitlements: true, _count: { select: { subscriptions: { where: { endedAt: null } } } } },
  });
  return sendData(
    res,
    plans.map(({ entitlements, _count, ...plan }) => ({
      ...plan,
      monthlyPrice: plan.monthlyPrice.toFixed(2),
      features: entitlements.map((row) => row.feature),
      activeTenants: _count.subscriptions,
    })),
  );
}

/** Creates a plan, or updates the one with the same code. */
export async function savePlan(req: Request, res: Response) {
  const { features, ...plan } = subscriptionPlanSchema.parse(req.body);
  const saved = await prisma.$transaction(async (tx) => {
    const before = await tx.subscriptionPlan.findUnique({ where: { code: plan.code } });
    const row = await tx.subscriptionPlan.upsert({ where: { code: plan.code }, create: plan, update: plan });
    await tx.featureEntitlement.deleteMany({ where: { planId: row.id } });
    await tx.featureEntitlement.createMany({
      data: [...new Set(features)].map((feature) => ({ planId: row.id, feature })),
    });
    await writeAudit(
      {
        userId: req.auth?.userId,
        action: before ? "subscription_plan.update" : "subscription_plan.create",
        entityType: "SubscriptionPlan",
        entityId: row.id,
        before: before
          ? { ...before, monthlyPrice: before.monthlyPrice.toFixed(2), createdAt: undefined, updatedAt: undefined }
          : undefined,
        after: { ...plan, features },
        ipAddress: clientIp(req.ip),
      },
      tx,
    );
    return row;
  });
  return sendData(res, { ...saved, monthlyPrice: saved.monthlyPrice.toFixed(2), features }, 201);
}

/** Platform admin: moves a tenant to another plan. */
export async function changeTenantSubscription(req: Request, res: Response) {
  const input = changeSubscriptionSchema.parse(req.body);
  const businessId = req.params.id as string;
  const business = await prisma.business.findUnique({ where: { id: businessId }, select: { id: true } });
  if (!business) throw notFound("Business not found");

  const subscription = await prisma.$transaction(async (tx) => {
    const before = await findCurrentSubscription(tx, businessId);
    const next = await changePlan(tx, { businessId, ...input });
    await writeAudit(
      {
        businessId,
        userId: req.auth?.userId,
        action: "subscription.change",
        entityType: "Subscription",
        entityId: next.id,
        metadata: { reason: input.reason },
        before: before ? { plan: before.plan.code, status: before.status } : undefined,
        after: { plan: next.plan.code, status: next.status },
        ipAddress: clientIp(req.ip),
      },
      tx,
    );
    return next;
  });
  return sendData(res, { ...subscription, plan: { code: subscription.plan.code, name: subscription.plan.name } }, 201);
}

/** The plans on offer, for the plan step of business setup. */
export async function listAvailablePlans(_req: Request, res: Response) {
  const plans = await prisma.subscriptionPlan.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { monthlyPrice: "asc" }],
    include: { entitlements: { select: { feature: true } } },
  });
  return sendData(
    res,
    plans.map((plan) => ({
      code: plan.code,
      name: plan.name,
      description: plan.description,
      monthlyPrice: plan.monthlyPrice.toFixed(2),
      currency: plan.currency,
      trialDays: plan.trialDays,
      limits: {
        users: plan.maxUsers,
        branches: plan.maxBranches,
        warehouses: plan.maxWarehouses,
        products: plan.maxProducts,
      },
      features: plan.entitlements.map((row) => row.feature),
      selfService: selfServicePlan(plan),
    })),
  );
}
