import type { SaveZakatInput, ZakatChoicesInput, ZakatPaidInput } from "@daljir/validation";
import { Prisma } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { conflict, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { syncLedger, type AccountingActor } from "../../accounting/application/accounting-service.js";
import { normalBalance } from "../../accounting/domain/ledger-math.js";
import { accountTotals } from "../../accounting/infrastructure/ledger-queries.js";
import { computeZakat, type ZakatChoices, type ZakatFigures } from "../domain/zakat.js";

export type ZakatActor = AccountingActor;

const ZERO = new Prisma.Decimal(0);
const D = (value: number) => new Prisma.Decimal(value);
const money = (value: Prisma.Decimal) => value.toFixed(2);
/** A customer debt this long past due is shown apart as doubtful; the owner decides whether it counts. */
export const DOUBTFUL_AFTER_DAYS = 180;

/** What the books say today, after posting anything still waiting, in the base currency. */
export async function zakatFigures(actor: ZakatActor): Promise<ZakatFigures> {
  await syncLedger(actor, 500);
  const businessId = actor.businessId;
  const doubtfulBefore = new Date(Date.now() - DOUBTFUL_AFTER_DAYS * 24 * 60 * 60 * 1000);
  const [totals, paymentAccounts, layers, selling, receivables, doubtful, payables] = await Promise.all([
    accountTotals(businessId, {}),
    prisma.paymentAccount.findMany({ where: { businessId }, select: { accountId: true } }),
    prisma.inventoryValuationLayer.aggregate({ where: { businessId }, _sum: { remainingValue: true } }),
    prisma.$queryRaw<Array<{ value: Prisma.Decimal | null }>>`
      SELECT SUM(sb."quantity" * COALESCE(v."selling_price", p."selling_price")) AS "value"
      FROM "stock_balances" sb
      JOIN "products" p ON p."id" = sb."product_id"
      LEFT JOIN "product_variants" v ON v."id" = sb."variant_id"
      WHERE sb."tenant_id" = ${businessId}::uuid AND sb."quantity" > 0`,
    prisma.invoice.aggregate({ where: { businessId, status: { not: "VOID" } }, _sum: { amountDue: true } }),
    prisma.customerDebt.aggregate({
      where: { businessId, status: { notIn: ["PAID", "CANCELLED"] }, dueDate: { lt: doubtfulBefore } },
      _sum: { outstandingAmount: true },
    }),
    prisma.purchase.aggregate({ where: { businessId, status: { not: "CANCELLED" } }, _sum: { amountDue: true } }),
  ]);
  // Money the business holds: cash, bank, mobile wallets, and every account a payment method lands in.
  const cashAccounts = new Set(paymentAccounts.map((row) => row.accountId));
  const cash = totals
    .filter((row) => cashAccounts.has(row.accountId) || ["CASH", "BANK", "MOBILE_MONEY"].includes(row.systemKey ?? ""))
    .reduce((sum, row) => sum.plus(normalBalance(row.type, row.debit, row.credit)), ZERO);
  const receivablesTotal = receivables._sum.amountDue ?? ZERO;
  const receivablesDoubtful = Prisma.Decimal.min(doubtful._sum.outstandingAmount ?? ZERO, receivablesTotal);
  const round = (value: Prisma.Decimal) => value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return {
    cash: round(cash),
    inventoryCost: round(layers._sum.remainingValue ?? ZERO),
    inventorySelling: round(selling[0]?.value ?? ZERO),
    receivablesGood: round(receivablesTotal.minus(receivablesDoubtful)),
    receivablesDoubtful: round(receivablesDoubtful),
    payables: round(payables._sum.amountDue ?? ZERO),
  };
}

function choicesOf(input: ZakatChoicesInput): ZakatChoices {
  return {
    valuation: input.valuation,
    nisabBasis: input.nisabBasis,
    metalPricePerGram: D(input.metalPricePerGram),
    yearBasis: input.yearBasis,
    includeDoubtful: input.includeDoubtful,
    otherAssets: D(input.otherAssets),
    otherLiabilities: D(input.otherLiabilities),
  };
}

export function figuresDto(figures: ZakatFigures) {
  return {
    cash: money(figures.cash),
    inventoryCost: money(figures.inventoryCost),
    inventorySelling: money(figures.inventorySelling),
    receivablesGood: money(figures.receivablesGood),
    receivablesDoubtful: money(figures.receivablesDoubtful),
    payables: money(figures.payables),
  };
}

function resultDto(result: ReturnType<typeof computeZakat>) {
  return {
    inventory: money(result.inventory),
    receivables: money(result.receivables),
    assets: money(result.assets),
    liabilities: money(result.liabilities),
    zakatableAmount: money(result.zakatableAmount),
    nisabAmount: money(result.nisabAmount),
    rate: result.rate.toString(),
    reachesNisab: result.reachesNisab,
    zakatDue: money(result.zakatDue),
  };
}

async function baseCurrency(businessId: string) {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { currency: true } });
  return business.currency;
}

export async function getFigures(actor: ZakatActor) {
  const [figures, currency] = await Promise.all([zakatFigures(actor), baseCurrency(actor.businessId)]);
  return { asOf: new Date().toISOString(), currency, doubtfulAfterDays: DOUBTFUL_AFTER_DAYS, ...figuresDto(figures) };
}

/** Works it out without saving, so the owner can try the choices. */
export async function preview(actor: ZakatActor, input: ZakatChoicesInput) {
  const figures = await zakatFigures(actor);
  return { figures: figuresDto(figures), result: resultDto(computeZakat(figures, choicesOf(input))) };
}

type Row = Prisma.ZakatCalculationGetPayload<{ include: { createdBy: { select: { fullName: true } } } }>;

export function calculationDto(row: Row) {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy?.fullName ?? null,
    figures: figuresDto(row),
    choices: {
      valuation: row.valuation,
      nisabBasis: row.nisabBasis,
      metalPricePerGram: row.metalPricePerGram.toString(),
      yearBasis: row.yearBasis,
      includeDoubtful: row.includeDoubtful,
      otherAssets: money(row.otherAssets),
      otherLiabilities: money(row.otherLiabilities),
    },
    zakatableAmount: money(row.zakatableAmount),
    nisabAmount: money(row.nisabAmount),
    rate: row.rate.toString(),
    reachesNisab: row.zakatDue.gt(ZERO),
    zakatDue: money(row.zakatDue),
    notes: row.notes,
    paidAmount: row.paidAmount ? money(row.paidAmount) : null,
    paidAt: row.paidAt?.toISOString() ?? null,
  };
}

const include = { createdBy: { select: { fullName: true } } } as const;

/** Keeps the day's figures and result, so a later change in the books does not rewrite it. */
export async function saveCalculation(actor: ZakatActor, input: SaveZakatInput) {
  const figures = await zakatFigures(actor);
  const choices = choicesOf(input);
  const result = computeZakat(figures, choices);
  const row = await prisma.zakatCalculation.create({
    data: {
      businessId: actor.businessId,
      ...figures,
      valuation: choices.valuation,
      nisabBasis: choices.nisabBasis,
      metalPricePerGram: choices.metalPricePerGram,
      yearBasis: choices.yearBasis,
      includeDoubtful: choices.includeDoubtful,
      otherAssets: choices.otherAssets,
      otherLiabilities: choices.otherLiabilities,
      zakatableAmount: result.zakatableAmount,
      nisabAmount: result.nisabAmount,
      rate: result.rate,
      zakatDue: result.zakatDue,
      notes: input.notes || null,
      createdById: actor.userId,
    },
    include,
  });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "zakat.calculated",
    entityType: "ZakatCalculation",
    entityId: row.id,
    metadata: { zakatableAmount: money(result.zakatableAmount), zakatDue: money(result.zakatDue) },
    ipAddress: actor.ipAddress,
  });
  return calculationDto(row);
}

export async function listCalculations(actor: ZakatActor) {
  const rows = await prisma.zakatCalculation.findMany({
    where: { businessId: actor.businessId },
    orderBy: { createdAt: "desc" },
    take: 20,
    include,
  });
  return rows.map(calculationDto);
}

/** Records that the zakat was paid. It is not an expense of the business, so nothing is posted to the books. */
export async function markPaid(actor: ZakatActor, id: string, input: ZakatPaidInput) {
  const row = await prisma.zakatCalculation.findFirst({ where: { id, businessId: actor.businessId } });
  if (!row) throw notFound("Zakat calculation not found");
  if (row.paidAt) throw conflict("This zakat is already marked as paid");
  const updated = await prisma.zakatCalculation.update({
    where: { id },
    data: { paidAmount: D(input.amount), paidAt: input.paidAt ?? new Date() },
    include,
  });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "zakat.paid",
    entityType: "ZakatCalculation",
    entityId: id,
    metadata: { amount: input.amount.toFixed(2) },
    ipAddress: actor.ipAddress,
  });
  return calculationDto(updated);
}
