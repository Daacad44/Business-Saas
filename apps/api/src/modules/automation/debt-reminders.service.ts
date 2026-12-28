import type { AutomationActionType, AutomationTriggerType, NotificationChannel } from "@prisma/client";
import type { Request, Response } from "express";
import { z } from "zod";
import { writeAudit } from "../../lib/audit.js";
import { clientIp } from "../../lib/business-setup.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";
import { forbidden } from "../../lib/errors.js";

/**
 * Debt reminders in one click (ADR-0017): three ready-made rules on the automation engine,
 * with message templates in the business's language. Before due, on the due day, and once
 * when overdue. Running it again changes the channel; it never makes copies.
 */

function assertTenant(req: Request) {
  if (!req.tenant || !req.auth) throw forbidden();
  return { tenant: req.tenant, auth: req.auth };
}

type Stage = "due_soon" | "due_today" | "overdue";
const STAGES: Array<{ stage: Stage; trigger: AutomationTriggerType; offsetDays: number | null; name: string }> = [
  { stage: "due_soon", trigger: "INVOICE_DUE_SOON", offsetDays: 2, name: "Debt reminder: 2 days before" },
  { stage: "due_today", trigger: "INVOICE_DUE_TODAY", offsetDays: null, name: "Debt reminder: due today" },
  { stage: "overdue", trigger: "INVOICE_OVERDUE", offsetDays: null, name: "Debt reminder: overdue" },
];
export const PRESET_DESCRIPTION = "Daljir One debt reminders (one-click set-up)";

const TEXT: Record<"so" | "en", Record<Stage, string>> = {
  so: {
    due_soon:
      "{{customerName}}, xusuusin: deyntaada {{amountDue}} ee {{businessName}} waxay dhacaysaa {{dueDate}}. Mahadsanid.",
    due_today:
      "{{customerName}}, maanta ({{dueDate}}) waa maalinta lacagta {{amountDue}} ee {{businessName}}. Fadlan bixi maanta. Mahadsanid.",
    overdue:
      "{{customerName}}, deyntaada {{amountDue}} ee {{businessName}} waxay dhacday {{dueDate}}. Fadlan bixi ama nala soo xiriir sida ugu dhakhsaha badan. Mahadsanid.",
  },
  en: {
    due_soon:
      "{{customerName}}, a reminder: your {{amountDue}} with {{businessName}} is due on {{dueDate}}. Thank you.",
    due_today:
      "{{customerName}}, today ({{dueDate}}) your {{amountDue}} with {{businessName}} is due. Please pay today. Thank you.",
    overdue:
      "{{customerName}}, your {{amountDue}} with {{businessName}} was due on {{dueDate}}. Please pay or contact us as soon as you can. Thank you.",
  },
};

const ACTION: Record<"WHATSAPP" | "SMS", AutomationActionType> = { WHATSAPP: "SEND_WHATSAPP", SMS: "SEND_SMS" };

const setupSchema = z.object({ channel: z.enum(["WHATSAPP", "SMS"]), enabled: z.boolean().default(true) });

async function presetRules(businessId: string) {
  return prisma.automationRule.findMany({
    where: { businessId, name: { in: STAGES.map((stage) => stage.name) } },
    include: { actions: true },
  });
}

async function status(businessId: string) {
  const rules = await presetRules(businessId);
  const channel = rules[0]?.actions.find((action) => action.type === "SEND_WHATSAPP")
    ? "WHATSAPP"
    : rules[0]?.actions.find((action) => action.type === "SEND_SMS")
      ? "SMS"
      : null;
  return {
    configured: rules.length === STAGES.length,
    enabled: rules.length > 0 && rules.every((rule) => rule.isActive),
    channel,
    rules: rules.map((rule) => ({ id: rule.id, name: rule.name, isActive: rule.isActive })),
  };
}

export async function getDebtReminders(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  return sendData(res, await status(tenant.businessId));
}

export async function setupDebtReminders(req: Request, res: Response) {
  const { tenant, auth } = assertTenant(req);
  const input = setupSchema.parse(req.body);
  const business = await prisma.business.findUniqueOrThrow({
    where: { id: tenant.businessId },
    select: { locale: true },
  });
  const language = business.locale === "en" ? "en" : "so";
  const channel: NotificationChannel = input.channel;

  await prisma.$transaction(async (tx) => {
    for (const stage of STAGES) {
      const key = `debt.${stage.stage}`;
      // A template the owner edited is kept as it is; only a missing one is created.
      const template =
        (await tx.notificationTemplate.findUnique({
          where: { businessId_key_channel: { businessId: tenant.businessId, key, channel } },
        })) ??
        (await tx.notificationTemplate.create({
          data: {
            businessId: tenant.businessId,
            key,
            channel,
            body: TEXT[language][stage.stage],
            variables: { customerName: "", amountDue: "", dueDate: "", businessName: "" },
          },
        }));

      const existing = await tx.automationRule.findUnique({
        where: { businessId_name: { businessId: tenant.businessId, name: stage.name } },
      });
      const rule =
        existing ??
        (await tx.automationRule.create({
          data: {
            businessId: tenant.businessId,
            name: stage.name,
            description: PRESET_DESCRIPTION,
            isActive: input.enabled,
          },
        }));
      if (existing) {
        await tx.automationRule.update({ where: { id: rule.id }, data: { isActive: input.enabled } });
        await tx.automationTrigger.deleteMany({ where: { ruleId: rule.id } });
        await tx.automationAction.deleteMany({ where: { ruleId: rule.id } });
      }
      await tx.automationTrigger.create({
        data: { businessId: tenant.businessId, ruleId: rule.id, type: stage.trigger, offsetDays: stage.offsetDays },
      });
      await tx.automationAction.create({
        data: { businessId: tenant.businessId, ruleId: rule.id, type: ACTION[input.channel], templateId: template.id },
      });
    }
    await writeAudit(
      {
        businessId: tenant.businessId,
        userId: auth.userId,
        action: "automation.debt_reminders_setup",
        entityType: "Business",
        entityId: tenant.businessId,
        after: { channel: input.channel, enabled: input.enabled, language },
        ipAddress: clientIp(req.ip),
      },
      tx,
    );
  });
  return sendData(res, await status(tenant.businessId));
}
