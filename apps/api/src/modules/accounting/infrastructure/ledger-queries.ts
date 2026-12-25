import { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma.js";
import type { AccountTotal } from "../domain/ledger-math.js";

const ZERO = new Prisma.Decimal(0);

/** Posted debits and credits per account, for entries dated in [start, end). */
export async function accountTotals(businessId: string, range: { start?: Date; end?: Date }): Promise<AccountTotal[]> {
  const [accounts, sums] = await Promise.all([
    prisma.ledgerAccount.findMany({ where: { businessId }, orderBy: { code: "asc" } }),
    prisma.journalLine.groupBy({
      by: ["accountId"],
      where: {
        businessId,
        entry: {
          status: "POSTED",
          entryDate: { ...(range.start ? { gte: range.start } : {}), ...(range.end ? { lt: range.end } : {}) },
        },
      },
      _sum: { debit: true, credit: true },
    }),
  ]);
  const byAccount = new Map(sums.map((row) => [row.accountId, row._sum]));
  return accounts.map((account) => ({
    accountId: account.id,
    code: account.code,
    name: account.name,
    type: account.type,
    systemKey: account.systemKey,
    debit: byAccount.get(account.id)?.debit ?? ZERO,
    credit: byAccount.get(account.id)?.credit ?? ZERO,
  }));
}

export const entryInclude = {
  period: { select: { name: true } },
  reversal: { select: { id: true } },
  createdBy: { select: { fullName: true } },
  lines: { include: { account: { select: { code: true, name: true } } }, orderBy: { lineNo: "asc" } },
} satisfies Prisma.JournalEntryInclude;

export type EntryRow = Prisma.JournalEntryGetPayload<{ include: typeof entryInclude }>;
