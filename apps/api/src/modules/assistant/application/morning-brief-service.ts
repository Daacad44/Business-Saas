import { businessMessagingConfig, localDate, morningBriefFigures, renderMorningBrief } from "@daljir/database";
import { resolveDriver as resolveBusinessDriver } from "@daljir/notifications";
import { env } from "../../../lib/env.js";
import { AppError, badRequest } from "../../../lib/errors.js";
import { integrationKey } from "../../../lib/integrations.js";
import { logger } from "../../../lib/logger.js";
import { prisma } from "../../../lib/prisma.js";
import type { TenantContext } from "../../../types/express.js";
import { resolveDriver as resolvePlatformDriver } from "../../notifications/service.js";

export type BriefChannel = "WHATSAPP" | "EMAIL";

type Person = { tenant: TenantContext; userId: string };

async function whatsAppReady(businessId: string): Promise<boolean> {
  const account = await prisma.integrationAccount.findUnique({
    where: { businessId_provider: { businessId, provider: "WHATSAPP_CLOUD" } },
    select: { status: true },
  });
  return account?.status === "ACTIVE";
}

/** The brief as this person would get it now: yesterday's figures, in their business's language. */
export async function previewBrief(person: Person) {
  const [business, user] = await Promise.all([
    prisma.business.findUniqueOrThrow({
      where: { id: person.tenant.businessId },
      select: { timezone: true, locale: true },
    }),
    prisma.user.findUniqueOrThrow({ where: { id: person.userId }, select: { fullName: true } }),
  ]);
  const figures = await morningBriefFigures(prisma, person.tenant.businessId, localDate(business.timezone));
  return renderMorningBrief(figures, {
    locale: business.locale === "en" ? "en" : "so",
    recipientName: user.fullName,
    link: `${env.WEB_ORIGIN}/dashboard`,
  });
}

export async function getBriefSettings(person: Person) {
  const membership = await prisma.membership.findUniqueOrThrow({
    where: { businessId_userId: { businessId: person.tenant.businessId, userId: person.userId } },
    select: { morningBrief: true, morningBriefChannel: true, user: { select: { phone: true, email: true } } },
  });
  return {
    enabled: membership.morningBrief,
    channel: (membership.morningBriefChannel === "WHATSAPP" ? "WHATSAPP" : "EMAIL") as BriefChannel,
    phone: membership.user.phone,
    email: membership.user.email,
    whatsappReady: await whatsAppReady(person.tenant.businessId),
    emailReady: resolvePlatformDriver("EMAIL").provider !== "noop",
    preview: await previewBrief(person),
  };
}

export async function saveBriefSettings(person: Person, input: { enabled: boolean; channel: BriefChannel }) {
  if (input.enabled && input.channel === "WHATSAPP") {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: person.userId }, select: { phone: true } });
    if (!user.phone) throw badRequest("Add your phone number to your account first");
  }
  await prisma.membership.update({
    where: { businessId_userId: { businessId: person.tenant.businessId, userId: person.userId } },
    data: { morningBrief: input.enabled, morningBriefChannel: input.channel },
  });
  return getBriefSettings(person);
}

/**
 * Sends the brief by the person's channel. WhatsApp only reaches someone who wrote to the
 * business number in the last 24 hours (Meta's rule for free-form messages), so when it
 * fails the brief goes by email instead.
 */
export async function deliverBrief(
  businessId: string,
  user: { phone: string | null; email: string },
  channel: BriefChannel,
  content: string,
): Promise<{ channel: BriefChannel; status: "SENT" | "FAILED"; error: string | null }> {
  let whatsAppError: string | null = null;
  if (channel === "WHATSAPP" && user.phone) {
    try {
      const config = await businessMessagingConfig(prisma, integrationKey(), businessId, "WHATSAPP");
      if (config?.whatsapp) {
        const driver = resolveBusinessDriver("WHATSAPP", { whatsapp: config.whatsapp }, logger);
        const result = await driver.send({ businessId, to: user.phone.replace(/\D/g, ""), content });
        if (result.status === "SENT") return { channel: "WHATSAPP", status: "SENT", error: null };
        whatsAppError = result.errorMessage ?? "WhatsApp did not accept the message";
      } else {
        whatsAppError = "No active WhatsApp account";
      }
    } catch (error) {
      whatsAppError = error instanceof Error ? error.message : "WhatsApp failed";
    }
  }
  const email = resolvePlatformDriver("EMAIL");
  if (email.provider === "noop") {
    return { channel, status: "FAILED", error: whatsAppError ?? "No email provider is configured" };
  }
  const result = await email.send({
    businessId,
    to: user.email,
    subject: "Daljir One: warbixinta subaxdii / morning brief",
    content,
  });
  return result.status === "SENT"
    ? { channel: "EMAIL", status: "SENT", error: whatsAppError }
    : { channel: "EMAIL", status: "FAILED", error: result.errorMessage ?? "Email failed" };
}

const recentSends = new Map<string, number[]>();

/** "Send me one now", to check it arrives. A few an hour per person. */
export async function sendBriefNow(person: Person) {
  const key = `${person.tenant.businessId}:${person.userId}`;
  const now = Date.now();
  const sent = (recentSends.get(key) ?? []).filter((at) => now - at < 60 * 60_000);
  if (sent.length >= 3) throw new AppError(429, "TOO_MANY_REQUESTS", "Try again in an hour");
  recentSends.set(key, [...sent, now]);

  const settings = await getBriefSettings(person);
  const result = await deliverBrief(
    person.tenant.businessId,
    { phone: settings.phone, email: settings.email },
    settings.channel,
    settings.preview,
  );
  if (result.status === "FAILED")
    throw new AppError(502, "BRIEF_NOT_SENT", result.error ?? "The brief could not be sent");
  return result;
}
