import { MODULE_KEYS } from "@daljir/types";
import type { Prisma } from "@prisma/client";
import { BUSINESS_TEMPLATES } from "./templates.js";

/** The plan a new business starts on. Free and unlimited until commercial plans are decided. */
export const DEFAULT_PLAN_CODE = "standard";

/**
 * Creates what the platform cannot run without, and nothing else:
 *   - the default plan, only if it does not exist (admins may edit it later)
 *   - industry template versions that are not published yet
 *   - for tenants older than these features: a subscription, and all modules on
 * Existing plans, template versions and tenant settings are never changed.
 */
export async function syncPlatformData(tx: Prisma.TransactionClient): Promise<void> {
  let plan = await tx.subscriptionPlan.findUnique({ where: { code: DEFAULT_PLAN_CODE } });
  if (!plan) {
    plan = await tx.subscriptionPlan.create({
      data: {
        code: DEFAULT_PLAN_CODE,
        name: "Standard",
        entitlements: { create: MODULE_KEYS.map((feature) => ({ feature })) },
      },
    });
  }

  for (const { code, name, businessType, version, config } of BUSINESS_TEMPLATES) {
    const template = await tx.businessTemplate.upsert({
      where: { code },
      create: { code, name, businessType },
      update: {},
    });
    const published = await tx.businessTemplateVersion.findUnique({
      where: { templateId_version: { templateId: template.id, version } },
    });
    if (!published) {
      await tx.businessTemplateVersion.create({
        data: { templateId: template.id, version, status: "PUBLISHED", configuration: config, publishedAt: new Date() },
      });
    }
  }

  const planId = plan.id;
  const unsubscribed = await tx.business.findMany({ where: { subscriptions: { none: {} } }, select: { id: true } });
  await tx.subscription.createMany({
    data: unsubscribed.map(({ id }) => ({
      businessId: id,
      planId,
      status: "ACTIVE" as const,
      changeReason: "Existing business moved to the default plan",
    })),
  });
  await tx.businessSettings.updateMany({
    where: { enabledModules: { isEmpty: true } },
    data: { enabledModules: [...MODULE_KEYS] },
  });
}
