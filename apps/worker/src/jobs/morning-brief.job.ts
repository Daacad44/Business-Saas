import { localDate, localHour, morningBriefFigures, renderMorningBrief, type BriefFigures } from "@daljir/database";
import { Prisma } from "@prisma/client";
import { env } from "../env.js";
import { logger } from "../lib/logger.js";
import { driverForBusiness } from "../lib/notifications.js";
import { prisma } from "../lib/prisma.js";

/** Briefs go out from this hour, business time. */
export const BRIEF_HOUR = 7;

/**
 * Sends each subscribed person their morning brief once per business day, from 07:00 in the
 * business's time zone (ADR-0016). The brief row is claimed before sending, so two workers,
 * or a retry, never send the same brief twice. WhatsApp that fails goes by email instead.
 */
export async function runMorningBriefs(now: Date = new Date()) {
  const subscribers = await prisma.membership.findMany({
    where: {
      morningBrief: true,
      status: "ACTIVE",
      business: { status: "ACTIVE" },
      user: { status: "ACTIVE" },
      role: { permissions: { some: { permission: { key: "reports.read" } } } },
    },
    select: {
      businessId: true,
      morningBriefChannel: true,
      user: { select: { id: true, fullName: true, email: true, phone: true } },
      business: { select: { timezone: true, locale: true } },
    },
  });

  const figuresByBusiness = new Map<string, BriefFigures>();
  let sent = 0;
  let failed = 0;
  for (const row of subscribers) {
    const { timezone, locale } = row.business;
    if (localHour(timezone, now) < BRIEF_HOUR) continue;
    const today = localDate(timezone, now);

    let claimId: string;
    try {
      const claim = await prisma.morningBrief.create({
        data: {
          businessId: row.businessId,
          userId: row.user.id,
          briefDate: new Date(`${today}T00:00:00Z`),
          channel: row.morningBriefChannel,
          status: "SENDING",
          content: "",
        },
      });
      claimId = claim.id;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") continue; // already sent today
      throw error;
    }

    try {
      let figures = figuresByBusiness.get(row.businessId);
      if (!figures) {
        figures = await morningBriefFigures(prisma, row.businessId, today);
        figuresByBusiness.set(row.businessId, figures);
      }
      const content = renderMorningBrief(figures, {
        locale: locale === "en" ? "en" : "so",
        recipientName: row.user.fullName,
        link: `${env.WEB_ORIGIN}/dashboard`,
      });

      let channel = row.morningBriefChannel === "WHATSAPP" ? "WHATSAPP" : "EMAIL";
      let status: "SENT" | "FAILED" = "FAILED";
      let errorMessage: string | null = null;
      if (channel === "WHATSAPP" && row.user.phone) {
        const result = await (
          await driverForBusiness(row.businessId, "WHATSAPP")
        ).send({
          businessId: row.businessId,
          to: row.user.phone.replace(/\D/g, ""),
          content,
        });
        if (result.status === "SENT") status = "SENT";
        else errorMessage = result.errorMessage ?? "WhatsApp did not accept the message";
      }
      if (status !== "SENT") {
        channel = "EMAIL";
        const result = await (
          await driverForBusiness(row.businessId, "EMAIL")
        ).send({
          businessId: row.businessId,
          to: row.user.email,
          subject: "Daljir One: warbixinta subaxdii / morning brief",
          content,
        });
        if (result.status === "SENT") status = "SENT";
        else errorMessage = result.errorMessage ?? errorMessage ?? "Email failed";
      }
      await prisma.morningBrief.update({
        where: { id: claimId },
        data: { channel, status, content, errorMessage },
      });
      if (status === "SENT") sent += 1;
      else failed += 1;
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message.slice(0, 300) : "unknown error";
      logger.error("Morning brief failed", { businessId: row.businessId, error: message });
      await prisma.morningBrief
        .update({ where: { id: claimId }, data: { status: "FAILED", errorMessage: message } })
        .catch(() => undefined);
    }
  }
  if (sent || failed) logger.info("Morning briefs", { sent, failed });
  return { subscribers: subscribers.length, sent, failed };
}
