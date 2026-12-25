import { Prisma } from "@prisma/client";
import { formatDateInTimezone, startOfDayInTimezone } from "@daljir/automation";
import type { StatementEntryType } from "@daljir/types";

const ZERO = new Prisma.Decimal(0);

export type StatementEntry = {
  date: Date;
  type: StatementEntryType;
  reference: string;
  description: string | null;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
};

/**
 * A running account. Debit raises what is owed, credit lowers it, so the
 * same rule reads both ways: a customer's debit is a sale, a supplier's
 * debit is a purchase. Entries on the same instant keep the order given,
 * which callers set as "documents first, then money".
 */
export function buildStatement(opening: Prisma.Decimal, entries: StatementEntry[]) {
  const ordered = entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.date.getTime() - b.entry.date.getTime() || a.index - b.index)
    .map(({ entry }) => entry);
  let balance = opening;
  let totalDebit = ZERO;
  let totalCredit = ZERO;
  const lines = ordered.map((entry) => {
    balance = balance.plus(entry.debit).minus(entry.credit);
    totalDebit = totalDebit.plus(entry.debit);
    totalCredit = totalCredit.plus(entry.credit);
    return { ...entry, balance };
  });
  return { openingBalance: opening, lines, totalDebit, totalCredit, closingBalance: balance };
}

/** What the entries before the period add up to. */
export function balanceOf(entries: Array<Pick<StatementEntry, "debit" | "credit">>) {
  return entries.reduce((sum, entry) => sum.plus(entry.debit).minus(entry.credit), ZERO);
}

/**
 * The period as instants: from the start of `from` to the end of `to`, both
 * calendar days in the business's time zone. Defaults: this month so far.
 * `end` is exclusive.
 */
export function statementPeriod(args: { from?: string; to?: string; timeZone: string }, now = new Date()) {
  const today = formatDateInTimezone(now, args.timeZone);
  const to = args.to ?? today;
  const from = args.from ?? `${to.slice(0, 8)}01`;
  const startOf = (day: string) => {
    const [year, month, date] = day.split("-").map(Number) as [number, number, number];
    // Midday UTC is the same calendar day in every time zone from -12 to +12.
    return startOfDayInTimezone(new Date(Date.UTC(year, month - 1, date, 12)), args.timeZone);
  };
  const [ty, tm, td] = to.split("-").map(Number) as [number, number, number];
  const dayAfter = new Date(Date.UTC(ty, tm - 1, td + 1, 12)).toISOString().slice(0, 10);
  return { from, to, start: startOf(from), end: startOf(dayAfter) };
}
