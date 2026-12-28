import type { CurrencySettingsInput } from "@daljir/validation";
import { Prisma, type PrismaClient } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { AppError } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import type { ForeignCash } from "../domain/currency.js";

type Db = PrismaClient | Prisma.TransactionClient;
export type CurrencyActor = { businessId: string; userId: string; ipAddress: string | null };

const ONE = new Prisma.Decimal(1);

/** The second currency, its latest rate and the note change is rounded to; null when there is none. */
export async function secondCurrency(db: Db, businessId: string) {
  const settings = await db.businessSettings.findUnique({
    where: { businessId },
    select: { secondCurrency: true, cashRoundingStep: true },
  });
  if (!settings?.secondCurrency) return null;
  const latest = await db.exchangeRate.findFirst({
    where: { businessId, currency: settings.secondCurrency },
    orderBy: { createdAt: "desc" },
    include: { setBy: { select: { fullName: true } } },
  });
  if (!latest) return null;
  return {
    currency: settings.secondCurrency,
    rate: latest.rate,
    step: settings.cashRoundingStep ?? ONE,
    setAt: latest.createdAt,
    setBy: latest.setBy?.fullName ?? null,
  };
}

export async function getCurrencySettings(businessId: string) {
  const [business, second] = await Promise.all([
    prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { currency: true } }),
    secondCurrency(prisma, businessId),
  ]);
  return {
    baseCurrency: business.currency,
    secondCurrency: second?.currency ?? null,
    rate: second ? second.rate.toString() : null,
    roundingStep: second ? second.step.toFixed(2) : null,
    rateSetAt: second ? second.setAt.toISOString() : null,
    rateSetBy: second?.setBy ?? null,
  };
}

export async function setCurrencySettings(actor: CurrencyActor, input: CurrencySettingsInput) {
  await prisma.$transaction(async (tx) => {
    const business = await tx.business.findUniqueOrThrow({
      where: { id: actor.businessId },
      select: { currency: true },
    });
    if (input.secondCurrency && input.secondCurrency === business.currency) {
      throw new AppError(400, "SAME_CURRENCY", `${business.currency} is already the main currency`);
    }
    const before = await secondCurrency(tx, actor.businessId);
    await tx.businessSettings.upsert({
      where: { businessId: actor.businessId },
      create: {
        businessId: actor.businessId,
        secondCurrency: input.secondCurrency,
        cashRoundingStep: input.roundingStep ?? null,
      },
      update: {
        secondCurrency: input.secondCurrency,
        ...(input.roundingStep !== undefined ? { cashRoundingStep: input.roundingStep } : {}),
      },
    });
    const rate = input.rate === undefined ? null : new Prisma.Decimal(input.rate);
    const changed =
      input.secondCurrency !== null &&
      rate !== null &&
      (before?.currency !== input.secondCurrency || !before.rate.equals(rate));
    if (changed) {
      await tx.exchangeRate.create({
        data: { businessId: actor.businessId, currency: input.secondCurrency!, rate: rate!, setById: actor.userId },
      });
    }
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "currency.settings_updated",
        entityType: "BusinessSettings",
        entityId: actor.businessId,
        metadata: {
          before: before ? { currency: before.currency, rate: before.rate.toString() } : null,
          after: { currency: input.secondCurrency, rate: rate?.toString() ?? null, roundingStep: input.roundingStep },
        },
        ipAddress: actor.ipAddress,
      },
      tx,
    );
  });
  return getCurrencySettings(actor.businessId);
}

export async function listRates(businessId: string, limit: number) {
  const rows = await prisma.exchangeRate.findMany({
    where: { businessId },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { setBy: { select: { fullName: true } } },
  });
  return rows.map((row) => ({
    id: row.id,
    currency: row.currency,
    rate: row.rate.toString(),
    setBy: row.setBy?.fullName ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}

/**
 * Checks cash in the second currency against the business's rate. Online, the till's rate
 * must be today's. An offline sale may carry any rate the business has set, since the till
 * used the one it last saw.
 */
export async function checkForeignCash(
  tx: Prisma.TransactionClient,
  businessId: string,
  foreign: ForeignCash[],
  options: { offline: boolean },
) {
  if (!foreign.length) return null;
  const second = await secondCurrency(tx, businessId);
  for (const cash of foreign) {
    if (!second || second.currency !== cash.currency) {
      throw new AppError(409, "CURRENCY_NOT_ACCEPTED", `This business does not take ${cash.currency} at the till`);
    }
    if (second.rate.equals(cash.rate)) continue;
    const known =
      options.offline &&
      (await tx.exchangeRate.findFirst({
        where: { businessId, currency: cash.currency, rate: cash.rate },
        select: { id: true },
      }));
    if (!known) {
      throw new AppError(
        409,
        "RATE_CHANGED",
        `The ${cash.currency} rate is now ${second.rate.toString()}. Check the amount with the customer.`,
        { rate: second.rate.toString() },
      );
    }
  }
  return second;
}
