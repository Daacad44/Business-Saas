import { formatDateInTimezone, startOfDayInTimezone } from "@daljir/automation";
import { Prisma, type LedgerAccountType } from "@prisma/client";

const ZERO = new Prisma.Decimal(0);

/** Assets and expenses grow with debits; liabilities, equity and income with credits. */
export function debitNormal(type: LedgerAccountType) {
  return type === "ASSET" || type === "EXPENSE";
}

/** Balance on the account's normal side. */
export function normalBalance(type: LedgerAccountType, debit: Prisma.Decimal, credit: Prisma.Decimal) {
  return debitNormal(type) ? debit.minus(credit) : credit.minus(debit);
}

export type AccountTotal = {
  accountId: string;
  code: string;
  name: string;
  type: LedgerAccountType;
  systemKey: string | null;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
};

const sum = (values: Prisma.Decimal[]) => values.reduce((total, value) => total.plus(value), ZERO);

/** Income, cost of sales, expenses and the two profit lines for a period. */
export function profitAndLoss(totals: AccountTotal[], costOfSalesKeys: readonly string[] = ["COGS"]) {
  const row = (account: AccountTotal) => ({
    accountId: account.accountId,
    code: account.code,
    name: account.name,
    amount: normalBalance(account.type, account.debit, account.credit),
  });
  const nonZero = (rows: ReturnType<typeof row>[]) => rows.filter((value) => !value.amount.isZero());
  const income = nonZero(totals.filter((account) => account.type === "INCOME").map(row));
  const costOfSales = nonZero(
    totals
      .filter((account) => account.type === "EXPENSE" && costOfSalesKeys.includes(account.systemKey ?? ""))
      .map(row),
  );
  const expenses = nonZero(
    totals
      .filter((account) => account.type === "EXPENSE" && !costOfSalesKeys.includes(account.systemKey ?? ""))
      .map(row),
  );
  const incomeTotal = sum(income.map((value) => value.amount));
  const costTotal = sum(costOfSales.map((value) => value.amount));
  const expenseTotal = sum(expenses.map((value) => value.amount));
  const grossProfit = incomeTotal.minus(costTotal);
  return {
    income: { rows: income, total: incomeTotal },
    costOfSales: { rows: costOfSales, total: costTotal },
    grossProfit,
    expenses: { rows: expenses, total: expenseTotal },
    netProfit: grossProfit.minus(expenseTotal),
  };
}

/** Assets = liabilities + equity + profit not yet closed into equity. */
export function balanceSheet(totals: AccountTotal[]) {
  const section = (type: LedgerAccountType) => {
    const rows = totals
      .filter((account) => account.type === type)
      .map((account) => ({
        accountId: account.accountId,
        code: account.code,
        name: account.name,
        amount: normalBalance(account.type, account.debit, account.credit),
      }))
      .filter((value) => !value.amount.isZero());
    return { rows, total: sum(rows.map((value) => value.amount)) };
  };
  const assets = section("ASSET");
  const liabilities = section("LIABILITY");
  const equity = section("EQUITY");
  const income = section("INCOME").total;
  const expense = section("EXPENSE").total;
  const currentEarnings = income.minus(expense);
  const totalLiabilitiesAndEquity = liabilities.total.plus(equity.total).plus(currentEarnings);
  return {
    assets,
    liabilities,
    equity,
    currentEarnings,
    totalLiabilitiesAndEquity,
    balanced: assets.total.eq(totalLiabilitiesAndEquity),
  };
}

/**
 * Calendar days in the business's time zone as instants. `end` is exclusive
 * (the start of the day after `to`). Defaults: this month so far.
 */
export function dayRange(args: { from?: string; to?: string; timeZone: string }, now = new Date()) {
  const to = args.to ?? formatDateInTimezone(now, args.timeZone);
  const from = args.from ?? `${to.slice(0, 8)}01`;
  return { from, to, start: dayStart(from, args.timeZone), end: dayStart(nextDay(to), args.timeZone) };
}

export function asOfEnd(asOf: string | undefined, timeZone: string, now = new Date()) {
  const day = asOf ?? formatDateInTimezone(now, timeZone);
  return { asOf: day, end: dayStart(nextDay(day), timeZone) };
}

function dayStart(day: string, timeZone: string) {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return startOfDayInTimezone(new Date(Date.UTC(year, month - 1, date, 12)), timeZone);
}

function nextDay(day: string) {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + 1, 12)).toISOString().slice(0, 10);
}
