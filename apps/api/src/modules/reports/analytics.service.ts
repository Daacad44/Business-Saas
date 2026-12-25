import { Prisma } from "@daljir/database";
import { reportSalesBreakdownQuerySchema } from "@daljir/validation";
import type { Request, Response } from "express";
import { reportBranches } from "../../lib/access-scope.js";
import { ensureEmployees } from "../employees/index.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";
import { averageStr, money, moneyStr, percentStr, subtractMoney } from "./lib/decimal.js";
import { resolveRange } from "./lib/date-range.js";
import { profitByGroup } from "./lib/raw.js";
import { assertTenant } from "./lib/tenant.js";
import { parseReportQuery } from "./lib/validate.js";

const DEFAULT_RANGE_DAYS = 30;
const NONE = "none";

type Range = { businessId: string; start: Date; end: Date; branchIds: string[] | undefined };

type SalesRow = { key: string | null; count: bigint; total: Prisma.Decimal; discount: Prisma.Decimal };
type AmountRow = { key: string | null; total: Prisma.Decimal; count: bigint };

function inIds(column: Prisma.Sql, ids: string[] | undefined) {
  return ids ? Prisma.sql`AND ${column} = ANY(${ids}::uuid[])` : Prisma.empty;
}

/** Completed sales per branch or cashier: count, money taken (tax included) and discounts. */
function salesBy(range: Range, column: Prisma.Sql) {
  return prisma.$queryRaw<SalesRow[]>`
    SELECT ${column}::text AS key, COUNT(*)::bigint AS count,
      COALESCE(SUM(s."total_amount"), 0) AS total, COALESCE(SUM(s."discount_amount"), 0) AS discount
    FROM "sales" s
    WHERE s."tenant_id" = ${range.businessId}::uuid AND s."status" = 'COMPLETED'
      AND s."sold_at" >= ${range.start} AND s."sold_at" < ${range.end}
      ${inIds(Prisma.sql`s."branch_id"`, range.branchIds)}
    GROUP BY ${column}
  `;
}

/** Returns in the range, credited to the branch and cashier of the original sale (as the profit figures are). */
function returnsBy(range: Range, column: Prisma.Sql) {
  return prisma.$queryRaw<AmountRow[]>`
    SELECT ${column}::text AS key, COALESCE(SUM(r."total_amount"), 0) AS total, COUNT(*)::bigint AS count
    FROM "sales_returns" r
    JOIN "sales" s ON s."id" = r."sale_id"
    WHERE r."tenant_id" = ${range.businessId}::uuid AND r."status" = 'COMPLETED'
      AND r."returned_at" >= ${range.start} AND r."returned_at" < ${range.end}
      ${inIds(Prisma.sql`s."branch_id"`, range.branchIds)}
    GROUP BY ${column}
  `;
}

const byKey = <T extends { key: string | null }>(rows: T[]) => new Map(rows.map((row) => [row.key ?? NONE, row]));

async function rangeFor(req: Request) {
  const { tenant } = assertTenant(req);
  const query = parseReportQuery(reportSalesBreakdownQuerySchema, req.query);
  const { start, end } = resolveRange(query.startDate, query.endDate, DEFAULT_RANGE_DAYS);
  return { businessId: tenant.businessId, start, end, branchIds: reportBranches(req) } satisfies Range;
}

/**
 * Branch comparison. Every column comes from the same definitions as the
 * sales, profit and expenses reports, so a branch's figures add up to the
 * business totals shown there.
 */
export async function getBranchComparison(req: Request, res: Response) {
  const range = await rangeFor(req);
  const branchColumn = Prisma.sql`s."branch_id"`;
  const [branches, sales, returns, profit, expenses] = await Promise.all([
    prisma.branch.findMany({
      where: { businessId: range.businessId, ...(range.branchIds ? { id: { in: range.branchIds } } : {}) },
      select: { id: true, name: true, code: true, status: true },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    }),
    salesBy(range, branchColumn),
    returnsBy(range, branchColumn),
    profitByGroup({ ...range, by: "branch" }),
    prisma.expense.groupBy({
      by: ["branchId"],
      where: {
        businessId: range.businessId,
        expenseDate: { gte: range.start, lt: range.end },
        ...(range.branchIds ? { branchId: { in: range.branchIds } } : {}),
      },
      _sum: { amount: true },
    }),
  ]);
  const salesMap = byKey(sales);
  const returnsMap = byKey(returns);
  const profitMap = byKey(profit);
  const expenseMap = new Map(expenses.map((row) => [row.branchId ?? NONE, row._sum.amount]));

  const rows = branches
    .filter((branch) => branch.status === "ACTIVE" || salesMap.has(branch.id) || expenseMap.has(branch.id))
    .map((branch) => {
      const sale = salesMap.get(branch.id);
      const revenue = money(profitMap.get(branch.id)?.revenue);
      const cost = money(profitMap.get(branch.id)?.cost);
      const grossProfit = subtractMoney(revenue, cost);
      const expense = money(expenseMap.get(branch.id));
      const salesTotal = money(sale?.total);
      const returnsTotal = money(returnsMap.get(branch.id)?.total);
      return {
        branchId: branch.id,
        branchName: branch.name,
        branchCode: branch.code,
        transactionCount: Number(sale?.count ?? 0n),
        salesTotal: moneyStr(salesTotal),
        returnsTotal: moneyStr(returnsTotal),
        netSales: moneyStr(subtractMoney(salesTotal, returnsTotal)),
        averageBasket: averageStr(sale?.total ?? null, Number(sale?.count ?? 0n)),
        revenue: moneyStr(revenue),
        grossProfit: moneyStr(grossProfit),
        marginPercent: percentStr(grossProfit, revenue),
        expenses: moneyStr(expense),
        operatingProfit: moneyStr(subtractMoney(grossProfit, expense)),
      };
    });

  // Expenses not tied to a branch belong to the whole business.
  const unassignedExpenses = range.branchIds ? money(0) : money(expenseMap.get(NONE));
  const sum = (key: "salesTotal" | "returnsTotal" | "netSales" | "revenue" | "grossProfit" | "expenses") =>
    rows.reduce((total, row) => total.plus(row[key]), new Prisma.Decimal(0));
  const totalExpenses = sum("expenses").plus(unassignedExpenses);

  return sendData(res, {
    range: { startDate: range.start.toISOString(), endDate: range.end.toISOString() },
    rows,
    totals: {
      transactionCount: rows.reduce((total, row) => total + row.transactionCount, 0),
      salesTotal: moneyStr(sum("salesTotal")),
      returnsTotal: moneyStr(sum("returnsTotal")),
      netSales: moneyStr(sum("netSales")),
      revenue: moneyStr(sum("revenue")),
      grossProfit: moneyStr(sum("grossProfit")),
      unassignedExpenses: moneyStr(unassignedExpenses),
      expenses: moneyStr(totalExpenses),
      operatingProfit: moneyStr(sum("grossProfit").minus(totalExpenses)),
    },
  });
}

/** Sales performance per employee (the cashier on each sale), within the caller's branches. */
export async function getEmployeePerformance(req: Request, res: Response) {
  const range = await rangeFor(req);
  await ensureEmployees(range.businessId);
  const cashierColumn = Prisma.sql`s."cashier_id"`;
  const [sales, returns, profit, voided] = await Promise.all([
    salesBy(range, cashierColumn),
    returnsBy(range, cashierColumn),
    profitByGroup({ ...range, by: "cashier" }),
    prisma.sale.groupBy({
      by: ["cashierId"],
      where: {
        businessId: range.businessId,
        status: "VOIDED",
        soldAt: { gte: range.start, lt: range.end },
        ...(range.branchIds ? { branchId: { in: range.branchIds } } : {}),
      },
      _count: true,
    }),
  ]);
  const salesMap = byKey(sales);
  const returnsMap = byKey(returns);
  const profitMap = byKey(profit);
  const voidMap = new Map(voided.map((row) => [row.cashierId ?? NONE, row._count]));
  const keys = new Set([...salesMap.keys(), ...returnsMap.keys(), ...voidMap.keys()]);
  const userIds = [...keys].filter((key) => key !== NONE);

  const memberships = await prisma.membership.findMany({
    where: { businessId: range.businessId, userId: { in: userIds } },
    select: {
      userId: true,
      role: { select: { name: true } },
      employee: { select: { id: true, employeeCode: true } },
      user: { select: { fullName: true } },
    },
  });
  const formerUsers = await prisma.user.findMany({
    where: { id: { in: userIds.filter((id) => !memberships.some((row) => row.userId === id)) } },
    select: { id: true, fullName: true },
  });
  const people = new Map<
    string,
    { name: string; role: string | null; employeeId: string | null; code: string | null }
  >();
  for (const row of memberships) {
    people.set(row.userId, {
      name: row.user.fullName,
      role: row.role.name,
      employeeId: row.employee?.id ?? null,
      code: row.employee?.employeeCode ?? null,
    });
  }
  for (const user of formerUsers)
    people.set(user.id, { name: user.fullName, role: null, employeeId: null, code: null });

  const rows = [...keys]
    .map((key) => {
      const sale = salesMap.get(key);
      const salesTotal = money(sale?.total);
      const returnsTotal = money(returnsMap.get(key)?.total);
      const revenue = money(profitMap.get(key)?.revenue);
      const grossProfit = subtractMoney(revenue, profitMap.get(key)?.cost);
      const person = key === NONE ? null : people.get(key);
      return {
        userId: key === NONE ? null : key,
        employeeId: person?.employeeId ?? null,
        employeeCode: person?.code ?? null,
        name: person?.name ?? null,
        roleName: person?.role ?? null,
        transactionCount: Number(sale?.count ?? 0n),
        salesTotal: moneyStr(salesTotal),
        discounts: moneyStr(sale?.discount),
        returnsCount: Number(returnsMap.get(key)?.count ?? 0n),
        returnsTotal: moneyStr(returnsTotal),
        netSales: moneyStr(subtractMoney(salesTotal, returnsTotal)),
        averageBasket: averageStr(sale?.total ?? null, Number(sale?.count ?? 0n)),
        grossProfit: moneyStr(grossProfit),
        voidedCount: voidMap.get(key) ?? 0,
      };
    })
    .sort((a, b) => Number(b.netSales) - Number(a.netSales) || (a.name ?? "").localeCompare(b.name ?? ""));

  return sendData(res, {
    range: { startDate: range.start.toISOString(), endDate: range.end.toISOString() },
    rows,
    totals: {
      transactionCount: rows.reduce((total, row) => total + row.transactionCount, 0),
      salesTotal: moneyStr(rows.reduce((total, row) => total.plus(row.salesTotal), new Prisma.Decimal(0))),
      netSales: moneyStr(rows.reduce((total, row) => total.plus(row.netSales), new Prisma.Decimal(0))),
      grossProfit: moneyStr(rows.reduce((total, row) => total.plus(row.grossProfit), new Prisma.Decimal(0))),
    },
  });
}
