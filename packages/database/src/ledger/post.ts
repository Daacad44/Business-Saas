import { Prisma, type JournalSource } from "@prisma/client";
import { postingPeriod } from "./periods.js";

const ZERO = new Prisma.Decimal(0);

export type DraftLine = {
  accountId: string;
  debit?: Prisma.Decimal;
  credit?: Prisma.Decimal;
  description?: string | null;
  partyType?: "CUSTOMER" | "SUPPLIER" | null;
  partyId?: string | null;
};

export class UnbalancedEntryError extends Error {}

/**
 * Rounds every line to the cent, drops empty ones, and nets a line that has
 * both sides. Throws if what is left does not balance.
 */
export function normaliseLines(lines: DraftLine[]) {
  const out: Array<
    Required<Pick<DraftLine, "accountId">> & { debit: Prisma.Decimal; credit: Prisma.Decimal } & DraftLine
  > = [];
  for (const line of lines) {
    const debit = (line.debit ?? ZERO).toDecimalPlaces(2);
    const credit = (line.credit ?? ZERO).toDecimalPlaces(2);
    if (debit.lt(0) || credit.lt(0)) throw new UnbalancedEntryError("A journal line cannot be negative");
    const net = debit.minus(credit);
    if (net.isZero()) continue;
    out.push({ ...line, debit: net.gt(0) ? net : ZERO, credit: net.lt(0) ? net.negated() : ZERO });
  }
  const totalDebit = out.reduce((sum, line) => sum.plus(line.debit), ZERO);
  const totalCredit = out.reduce((sum, line) => sum.plus(line.credit), ZERO);
  if (!totalDebit.eq(totalCredit)) {
    throw new UnbalancedEntryError(
      `Debits ${totalDebit.toFixed(2)} and credits ${totalCredit.toFixed(2)} do not balance`,
    );
  }
  return { lines: out, totalDebit, totalCredit };
}

async function nextEntryNumber(tx: Prisma.TransactionClient, businessId: string) {
  const key = `seq:JE:${businessId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  const count = await tx.journalEntry.count({ where: { businessId, entryNumber: { not: null } } });
  return `JE-${String(count + 1).padStart(6, "0")}`;
}

/**
 * Posts one balanced entry inside the caller's transaction. The database
 * re-checks the balance when the entry turns POSTED and freezes it after.
 * Returns null when nothing is left to post (all lines zero).
 */
export async function postEntry(
  tx: Prisma.TransactionClient,
  args: {
    businessId: string;
    timeZone: string;
    date: Date;
    source: JournalSource;
    sourceId?: string | null;
    sourceKey?: string | null;
    memo?: string | null;
    lines: DraftLine[];
    userId?: string | null;
    reversesId?: string | null;
  },
) {
  const { lines, totalDebit, totalCredit } = normaliseLines(args.lines);
  if (lines.length === 0) return null;
  const { period, entryDate } = await postingPeriod(tx, args.businessId, args.date, args.timeZone);
  const entry = await tx.journalEntry.create({
    data: {
      businessId: args.businessId,
      entryDate,
      periodId: period.id,
      source: args.source,
      sourceId: args.sourceId ?? null,
      sourceKey: args.sourceKey ?? null,
      memo: entryDate.getTime() === args.date.getTime() ? (args.memo ?? null) : lateMemo(args.memo, args.date),
      totalDebit,
      totalCredit,
      reversesId: args.reversesId ?? null,
      createdById: args.userId ?? null,
    },
  });
  await tx.journalLine.createMany({
    data: lines.map((line, index) => ({
      businessId: args.businessId,
      entryId: entry.id,
      lineNo: index + 1,
      accountId: line.accountId,
      debit: line.debit,
      credit: line.credit,
      description: line.description ?? null,
      partyType: line.partyType ?? null,
      partyId: line.partyId ?? null,
    })),
  });
  return tx.journalEntry.update({
    where: { id: entry.id },
    data: {
      status: "POSTED",
      entryNumber: await nextEntryNumber(tx, args.businessId),
      postedAt: new Date(),
      postedById: args.userId ?? null,
    },
  });
}

function lateMemo(memo: string | null | undefined, original: Date) {
  const note = `Dated ${original.toISOString().slice(0, 10)}, posted in the next open period`;
  return memo ? `${memo} (${note})` : note;
}

/**
 * Reverses a posted entry with a mirror entry: the only way to correct the
 * ledger. An entry can be reversed once.
 */
export async function reverseEntry(
  tx: Prisma.TransactionClient,
  args: {
    businessId: string;
    timeZone: string;
    entryId: string;
    date?: Date;
    memo?: string | null;
    userId?: string | null;
  },
) {
  const original = await tx.journalEntry.findFirst({
    where: { id: args.entryId, businessId: args.businessId },
    include: { lines: { orderBy: { lineNo: "asc" } }, reversal: { select: { id: true } } },
  });
  if (!original) throw new Error("Journal entry not found");
  if (original.status !== "POSTED") throw new Error("Only a posted entry can be reversed");
  if (original.reversal) throw new Error("This entry is already reversed");
  if (original.reversesId) throw new Error("A reversal cannot itself be reversed; post a new entry instead");
  return postEntry(tx, {
    businessId: args.businessId,
    timeZone: args.timeZone,
    date: args.date ?? new Date(),
    source: "REVERSAL",
    sourceId: original.id,
    sourceKey: `REVERSAL:${original.id}`,
    memo: args.memo ?? `Reverses ${original.entryNumber}`,
    reversesId: original.id,
    userId: args.userId,
    lines: original.lines.map((line) => ({
      accountId: line.accountId,
      debit: line.credit,
      credit: line.debit,
      description: line.description,
      partyType: line.partyType as DraftLine["partyType"],
      partyId: line.partyId,
    })),
  });
}
