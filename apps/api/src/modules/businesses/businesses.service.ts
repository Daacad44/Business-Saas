import { addEmployeeRecord } from "../employees/index.js";
import { createBusinessSchema, updateBusinessSchema, updateBusinessSettingsSchema } from "@daljir/validation";
import { z } from "zod";
import { MODULE_KEYS } from "@daljir/types";
import type { Prisma } from "@prisma/client";
import type { Request, Response } from "express";
import { writeAudit } from "../../lib/audit.js";
import { assertBusinessNameFree, isBusinessNameFree } from "../../lib/business-name.js";
import { provisionBusinessRoles, uniqueSlug, clientIp } from "../../lib/business-setup.js";
import { setBusinessCookie } from "../../lib/cookies.js";
import { conflict, forbidden, notFound, unauthorized } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";
import { applyTemplate } from "../business-templates/index.js";
import { changePlan, selfServicePlan } from "../subscriptions/index.js";
import { toSessionPayload } from "../auth/auth.presenter.js";

/** The previous values of exactly the fields an update touches. */
function pickChanged(before: object, input: object) {
  const previous = before as Record<string, unknown>;
  return Object.fromEntries(Object.keys(input).map((key) => [key, previous[key] ?? null])) as Prisma.InputJsonObject;
}

export async function createBusiness(req: Request, res: Response) {
  if (!req.auth) {
    throw unauthorized();
  }

  const input = createBusinessSchema.parse(req.body);
  if (input.planCode) {
    const plan = await prisma.subscriptionPlan.findUnique({ where: { code: input.planCode } });
    if (!plan || !plan.isActive) throw notFound("Subscription plan not found");
    // Paid plans without a trial are switched on by the platform team after payment.
    if (!selfServicePlan(plan)) throw forbidden("This plan is activated by Daljir One after payment");
  }

  await assertBusinessNameFree(prisma, input.name);

  const result = await prisma.$transaction(
    async (tx) => {
      const business = await tx.business.create({
        data: {
          name: input.name,
          slug: uniqueSlug(input.name),
          type: input.type,
          phone: input.phone,
          email: input.email,
          currency: input.currency,
          timezone: input.timezone,
          locale: input.locale,
        },
      });

      await tx.businessSettings.create({
        data: { businessId: business.id },
      });
      await changePlan(tx, {
        businessId: business.id,
        planCode: input.planCode,
        startTrial: true,
        reason: "Business created",
      });
      const template = await applyTemplate(tx, business.id, input.type);
      if (!template) {
        await tx.businessSettings.update({
          where: { businessId: business.id },
          data: { enabledModules: [...MODULE_KEYS] },
        });
      }

      await provisionBusinessRoles(business.id, tx);

      const ownerRole = await tx.role.findUniqueOrThrow({
        where: { businessId_slug: { businessId: business.id, slug: "owner" } },
      });

      const membership = await tx.membership.create({
        data: {
          businessId: business.id,
          userId: req.auth!.userId,
          roleId: ownerRole.id,
        },
      });
      await addEmployeeRecord(tx, membership);

      const branch = await tx.branch.create({
        data: {
          businessId: business.id,
          name: input.branch.name,
          code: input.branch.code.toUpperCase(),
          address: input.branch.address,
          phone: input.branch.phone,
          isDefault: true,
        },
      });

      const warehouse = await tx.warehouse.create({
        data: {
          businessId: business.id,
          branchId: branch.id,
          name: input.warehouse.name,
          code: input.warehouse.code.toUpperCase(),
          isDefault: true,
        },
      });

      await writeAudit(
        {
          businessId: business.id,
          userId: req.auth!.userId,
          action: "business.onboard",
          entityType: "Business",
          entityId: business.id,
          metadata: {
            branchId: branch.id,
            warehouseId: warehouse.id,
            template: template ? `${template.template.code}@${template.version}` : null,
          },
          ipAddress: clientIp(req.ip),
        },
        tx,
      );

      return { business, branch, warehouse };
    },
    { timeout: 20000, maxWait: 10000 },
  );

  await prisma.userPreference.upsert({
    where: { userId: req.auth.userId },
    create: { userId: req.auth.userId, lastActiveTenant: result.business.id },
    update: { lastActiveTenant: result.business.id },
  });
  setBusinessCookie(res, result.business.id);
  const session = await toSessionPayload(req.auth.userId, result.business.id);
  return sendData(res, { ...result, session }, 201);
}

export async function getCurrent(req: Request, res: Response) {
  if (!req.tenant) {
    throw forbidden();
  }
  const business = await prisma.business.findFirst({
    where: { id: req.tenant.businessId },
    include: { settings: true },
  });
  if (!business) {
    throw notFound("Business not found");
  }
  return sendData(res, business);
}

/**
 * The business at a glance, for its profile page: how many active branches, warehouses,
 * team members, products, customers and suppliers it has, and the plan it is on.
 * Counts only; every member may see them.
 */
export async function getSummary(req: Request, res: Response) {
  if (!req.tenant) {
    throw forbidden();
  }
  const businessId = req.tenant.businessId;
  const [branches, warehouses, members, products, customers, suppliers, subscription] = await prisma.$transaction([
    prisma.branch.count({ where: { businessId, status: "ACTIVE" } }),
    prisma.warehouse.count({ where: { businessId, status: "ACTIVE" } }),
    prisma.membership.count({ where: { businessId, status: "ACTIVE" } }),
    prisma.product.count({ where: { businessId, status: "ACTIVE" } }),
    prisma.customer.count({ where: { businessId, status: "ACTIVE" } }),
    prisma.supplier.count({ where: { businessId, status: "ACTIVE" } }),
    prisma.subscription.findFirst({
      where: { businessId, endedAt: null },
      orderBy: { startedAt: "desc" },
      select: { status: true, currentPeriodEnd: true, trialEndsAt: true, plan: { select: { name: true } } },
    }),
  ]);
  return sendData(res, {
    counts: { branches, warehouses, members, products, customers, suppliers },
    plan: subscription
      ? {
          name: subscription.plan.name,
          status: subscription.status,
          currentPeriodEnd: subscription.currentPeriodEnd,
          trialEndsAt: subscription.trialEndsAt,
        }
      : null,
  });
}

export async function updateCurrent(req: Request, res: Response) {
  if (!req.tenant) {
    throw forbidden();
  }
  const input = updateBusinessSchema.parse(req.body);
  if (input.name) await assertBusinessNameFree(prisma, input.name, req.tenant.businessId);
  const before = await prisma.business.findUniqueOrThrow({ where: { id: req.tenant.businessId } });
  const business = await prisma.business.update({
    where: { id: req.tenant.businessId },
    data: input,
  });
  await writeAudit({
    businessId: req.tenant.businessId,
    userId: req.auth?.userId,
    action: "business.update",
    entityType: "Business",
    entityId: business.id,
    before: pickChanged(before, input),
    after: input,
    ipAddress: clientIp(req.ip),
  });
  return sendData(res, business);
}

export async function getSettings(req: Request, res: Response) {
  if (!req.tenant) {
    throw forbidden();
  }
  const settings = await prisma.businessSettings.findUnique({
    where: { businessId: req.tenant.businessId },
  });
  if (!settings) {
    throw notFound("Settings not found");
  }
  return sendData(res, settings);
}

export async function updateSettings(req: Request, res: Response) {
  if (!req.tenant) {
    throw forbidden();
  }
  const input = updateBusinessSettingsSchema.parse(req.body);
  const before = await prisma.businessSettings.findUniqueOrThrow({ where: { businessId: req.tenant.businessId } });
  if (input.inventoryValuationMethod && input.inventoryValuationMethod !== before.inventoryValuationMethod) {
    // One method for the life of the stock records: changing it later would
    // cost old and new issues on different bases (blueprint 12.4).
    const moved = await prisma.stockMovement.findFirst({
      where: { businessId: req.tenant.businessId },
      select: { id: true },
    });
    if (moved) {
      throw conflict("The valuation method can only be chosen before the first stock movement");
    }
  }
  const settings = await prisma.businessSettings.update({
    where: { businessId: req.tenant.businessId },
    data: input,
  });
  await writeAudit({
    businessId: req.tenant.businessId,
    userId: req.auth?.userId,
    action: "business.settings.update",
    entityType: "BusinessSettings",
    entityId: settings.id,
    before: pickChanged(before, input),
    after: input,
    ipAddress: clientIp(req.ip),
  });
  return sendData(res, settings);
}

const businessNameQuerySchema = z.object({ name: z.string().trim().min(2).max(160) });

/** Lets onboarding say "this name is taken" before the last step. Signed-in people only. */
export async function nameAvailable(req: Request, res: Response) {
  if (!req.auth) {
    throw unauthorized();
  }
  const { name } = businessNameQuerySchema.parse(req.query);
  // For a new business: the current one counts too (renames go through PATCH /current).
  return sendData(res, { available: await isBusinessNameFree(prisma, name) });
}
