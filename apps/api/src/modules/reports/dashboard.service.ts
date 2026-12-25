import { reportDashboardQuerySchema } from "@daljir/validation";
import type { Request, Response } from "express";
import { reportBranches, reportWarehouses } from "../../lib/access-scope.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";
import { openOutstandingDebtWhere, overdueDebtWhere, resolveBusinessTimezone } from "../customers/timezone.js";
import { moneyStr, subtractMoney } from "./lib/decimal.js";
import { dayStart, exclusiveUpperBound, monthStart, weekStart } from "./lib/date-range.js";
import { lowStockCount, periodTotals } from "./lib/raw.js";
import { assertTenant } from "./lib/tenant.js";
import { parseReportQuery } from "./lib/validate.js";

async function periodSummary(businessId: string, start: Date, end: Date, branchIds: string[] | undefined) {
  const paymentScope = branchIds ? { invoice: { sale: { branchId: { in: branchIds } } } } : {};
  const [totals, received, refunded] = await Promise.all([
    periodTotals({ businessId, start, end, branchIds }),
    prisma.payment.aggregate({
      where: { businessId, status: "COMPLETED", kind: "RECEIPT", paidAt: { gte: start, lt: end }, ...paymentScope },
      _sum: { amount: true },
    }),
    prisma.payment.aggregate({
      where: { businessId, status: "COMPLETED", kind: "REFUND", paidAt: { gte: start, lt: end }, ...paymentScope },
      _sum: { amount: true },
    }),
  ]);

  return {
    revenue: moneyStr(subtractMoney(totals.sales_total, totals.returns_total)),
    transactionCount: Number(totals.transaction_count),
    grossProfit: moneyStr(totals.gross_profit),
    // Net of refunds handed back on returns.
    cashCollected: moneyStr(subtractMoney(received._sum.amount, refunded._sum.amount)),
  };
}

export async function getDashboard(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const query = parseReportQuery(reportDashboardQuerySchema, req.query);
  const asOf = query.asOf ?? new Date();
  const end = exclusiveUpperBound(asOf);
  const timezone = await resolveBusinessTimezone(tenant.businessId);
  // A member limited to some branches sees their branches' figures.
  const branchIds = reportBranches(req);
  const warehouseIds = reportWarehouses(req);
  const debtScope = branchIds ? { invoice: { sale: { branchId: { in: branchIds } } } } : {};

  const [today, thisWeek, thisMonth, outstanding, lowStock, overdueDebtCount] = await Promise.all([
    periodSummary(tenant.businessId, dayStart(asOf, timezone), end, branchIds),
    periodSummary(tenant.businessId, weekStart(asOf, timezone), end, branchIds),
    periodSummary(tenant.businessId, monthStart(asOf, timezone), end, branchIds),
    prisma.customerDebt.aggregate({
      // Same open-debt predicate as GET /debts/aging and
      // GET /reports/receivables/aging — cancelled (or paid) rows that
      // still carry a leftover balance must not inflate this total.
      where: { businessId: tenant.businessId, ...openOutstandingDebtWhere(), ...debtScope },
      _sum: { outstandingAmount: true },
    }),
    lowStockCount({ businessId: tenant.businessId, warehouseIds }),
    prisma.customerDebt.count({
      where: { businessId: tenant.businessId, ...overdueDebtWhere(asOf, timezone), ...debtScope },
    }),
  ]);

  return sendData(res, {
    asOf: asOf.toISOString(),
    today,
    thisWeek,
    thisMonth,
    outstandingReceivables: moneyStr(outstanding._sum.outstandingAmount),
    lowStockCount: lowStock,
    overdueDebtCount,
  });
}
