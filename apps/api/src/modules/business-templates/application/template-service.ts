import { businessTemplateConfigSchema, type BusinessTemplateConfig } from "@daljir/database";
import type { BusinessType, Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma.js";

/** Newest published version for a type of business, or null when the type has no template. */
export async function findTemplateFor(db: Prisma.TransactionClient | typeof prisma, businessType: BusinessType) {
  const version = await db.businessTemplateVersion.findFirst({
    where: { status: "PUBLISHED", template: { businessType } },
    orderBy: { version: "desc" },
    include: { template: true },
  });
  return version ? { ...version, config: businessTemplateConfigSchema.parse(version.configuration) } : null;
}

/**
 * COPIES a template into a new business. From then on the business owns its
 * units, categories, modules and settings; publishing a newer template version
 * never changes them (blueprint 7.2).
 */
export async function applyTemplate(tx: Prisma.TransactionClient, businessId: string, businessType: BusinessType) {
  const template = await findTemplateFor(tx, businessType);
  if (!template) return null;
  const config: BusinessTemplateConfig = template.config;
  await tx.unit.createMany({ data: config.units.map((unit) => ({ businessId, ...unit })) });
  await tx.category.createMany({ data: config.categories.map((name) => ({ businessId, name })) });
  await tx.businessSettings.update({
    where: { businessId },
    data: {
      enabledModules: config.modules,
      templateVersionId: template.id,
      extra: { tracking: config.tracking, productAttributes: config.productAttributes },
    },
  });
  return template;
}
