import { businessMessagingConfig } from "@daljir/database";
import { resolveDriver } from "@daljir/notifications";
import { Prisma } from "@prisma/client";
import { env } from "../../../lib/env.js";
import { AppError } from "../../../lib/errors.js";
import { integrationKey } from "../../../lib/integrations.js";
import { logger } from "../../../lib/logger.js";
import { prisma } from "../../../lib/prisma.js";
import { requestContext } from "../../../lib/request-context.js";
import { tenantContextFor, tenantMembershipInclude } from "../../../middleware/tenant.js";
import type { Locale } from "./engine-types.js";
import { ask } from "./assistant-service.js";

/**
 * The assistant on WhatsApp. A member of the business writes to the business's WhatsApp
 * number ("iibka maanta?") and gets the same answer the web assistant would give, with the
 * same permissions and branch scope. People who are not members of the business (customers
 * writing to the shop) are left alone: they get no reply from the assistant.
 */

export type InboundText = { id: string; from: string; text: string };

/** Conversations on WhatsApp continue for a day, then a new one starts. */
const CONVERSATION_GAP_MS = 24 * 60 * 60_000;
const MAX_REPLY = 3500;

/** Digits only, without a leading 00. "+252 61-555 7788" and "252615557788" match. */
export function phoneDigits(phone: string): string {
  return phone.replace(/\D/g, "").replace(/^00/, "");
}

/** Same number when the last nine digits agree (the local number without country code or 0). */
export function samePhone(a: string, b: string): boolean {
  const x = phoneDigits(a);
  const y = phoneDigits(b);
  if (x.length < 7 || y.length < 7) return false;
  return x.slice(-9) === y.slice(-9);
}

const SOMALI_WORDS =
  /\b(maanta|shalay|iib\w*|immisa|imisa|alaab\w*|deyn\w*|waa|maxaa|maxaan|sidee|yaa|bisha|toddobaad\w*|faa'iido|kayd\w*|caawi\w*|haa|maya|mahadsanid|fadlan|salaan|subax)\b/i;

/** Somali when the message reads Somali; otherwise the business's language. */
export function detectLocale(text: string, fallback: string): Locale {
  if (SOMALI_WORDS.test(text)) return "so";
  if (/\b(the|what|how|sales|today|stock|who|owe)\b/i.test(text)) return "en";
  return fallback === "en" ? "en" : "so";
}

const REPLIES = {
  en: {
    noAccess:
      "You do not have access to the Daljir One assistant in this business. Ask the owner to give your role the assistant permission.",
    limit: "You have reached today's limit of questions to the assistant. Try again tomorrow.",
    failed: "Sorry, I could not answer that just now. Please try again in a moment.",
    confirm: (link: string) => `To place this order, open the assistant and press Confirm: ${link}`,
    readOnly: "The subscription has ended, so the assistant is paused. Renew it in Daljir One to continue.",
  },
  so: {
    noAccess:
      "Uma lihid oggolaansho kaaliyaha Daljir One ee ganacsigan. Weydii milkiilaha inuu doorkaaga siiyo oggolaanshaha kaaliyaha.",
    limit: "Waxaad gaartay xadka su'aalaha maanta. Berri mar kale isku day.",
    failed: "Waan ka xumahay, hadda kama jawaabi karo. Fadlan mar kale isku day.",
    confirm: (link: string) => `Si aad dalabkan u gudbiso, fur kaaliyaha oo riix Xaqiiji: ${link}`,
    readOnly:
      "Rukhsaddu way dhammaatay, sidaa darteed kaaliyaha waa la hakiyay. Ka cusboonaysii Daljir One si aad u sii wadato.",
  },
} as const;

/** Records each message once (WhatsApp may resend a webhook) and answers it in the background. */
export async function receiveInboundMessages(businessId: string, messages: InboundText[]): Promise<number> {
  let accepted = 0;
  for (const message of messages) {
    const body = message.text.trim().slice(0, 2000);
    if (!body || !message.id) continue;
    try {
      const row = await prisma.whatsAppInbound.create({
        data: { businessId, providerMessageId: message.id, fromPhone: phoneDigits(message.from).slice(0, 32), body },
      });
      accepted += 1;
      void answerInbound(row.id);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") continue; // seen before
      throw error;
    }
  }
  return accepted;
}

async function sendWhatsApp(businessId: string, to: string, content: string) {
  const config = await businessMessagingConfig(prisma, integrationKey(), businessId, "WHATSAPP");
  if (!config?.whatsapp) throw new Error("The business has no active WhatsApp account");
  const driver = resolveDriver("WHATSAPP", { whatsapp: config.whatsapp }, logger);
  const result = await driver.send({ businessId, to, content: content.slice(0, MAX_REPLY) });
  if (result.status !== "SENT") throw new Error(result.errorMessage ?? "WhatsApp did not accept the reply");
}

/** Finds who wrote, answers as them, and replies. Every outcome is recorded on the row. */
export async function answerInbound(inboundId: string): Promise<void> {
  const inbound = await prisma.whatsAppInbound.findUnique({ where: { id: inboundId } });
  if (!inbound || inbound.status !== "RECEIVED") return;
  const finish = (data: Prisma.WhatsAppInboundUpdateInput) =>
    prisma.whatsAppInbound.update({ where: { id: inbound.id }, data: { ...data, answeredAt: new Date() } });

  try {
    const business = await prisma.business.findUniqueOrThrow({
      where: { id: inbound.businessId },
      select: { status: true, locale: true },
    });
    const memberships = await prisma.membership.findMany({
      where: { businessId: inbound.businessId, status: "ACTIVE", user: { status: "ACTIVE", phone: { not: null } } },
      include: { ...tenantMembershipInclude, user: { select: { id: true, phone: true } } },
    });
    const matches = memberships.filter((row) => row.user.phone && samePhone(row.user.phone, inbound.fromPhone));
    // Not a member (or the number is shared by several): a customer, most likely. No reply.
    if (business.status !== "ACTIVE" || matches.length !== 1) {
      await finish({ status: "IGNORED" });
      return;
    }
    const membership = matches[0]!;
    const locale = detectLocale(inbound.body, business.locale);
    const words = REPLIES[locale];
    const { tenant, readOnly } = tenantContextFor(membership);

    let reply: string;
    if (!tenant.permissions.includes("ai.use")) {
      reply = words.noAccess;
    } else if (readOnly) {
      reply = words.readOnly;
    } else {
      const context = requestContext();
      if (context) context.scope = tenant.scope;
      const recent = await prisma.aiConversation.findFirst({
        where: {
          businessId: inbound.businessId,
          userId: membership.userId,
          channel: "WHATSAPP",
          updatedAt: { gte: new Date(Date.now() - CONVERSATION_GAP_MS) },
        },
        orderBy: { updatedAt: "desc" },
        select: { id: true },
      });
      try {
        const result = await ask(
          { tenant, userId: membership.userId, ipAddress: null },
          recent?.id ?? null,
          inbound.body,
          locale,
          "WHATSAPP",
        );
        reply = result.answer.content;
        if (result.answer.proposal) reply += `\n\n${words.confirm(`${env.WEB_ORIGIN}/assistant`)}`;
      } catch (error) {
        if (error instanceof AppError && error.code === "AI_LIMIT_REACHED") reply = words.limit;
        else throw error;
      }
    }

    await sendWhatsApp(inbound.businessId, inbound.fromPhone, reply);
    await finish({ status: "ANSWERED", reply, user: { connect: { id: membership.userId } } });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "unknown error";
    logger.error("WhatsApp assistant could not answer", { businessId: inbound.businessId, error: message });
    await finish({ status: "FAILED", errorMessage: message }).catch(() => undefined);
  }
}
