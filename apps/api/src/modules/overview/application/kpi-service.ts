import { Prisma } from "@daljir/database";
import type { OverviewKpi, OverviewModule } from "@daljir/types";
import { prisma } from "../../../lib/prisma.js";
import type { TenantContext } from "../../../types/express.js";
import { accountTotals } from "../../accounting/infrastructure/ledger-queries.js";
import { syncLedger } from "../../accounting/application/accounting-service.js";
import { normalBalance, profitAndLoss } from "../../accounting/domain/ledger-math.js";
import { openOutstandingDebtWhere, resolveBusinessTimezone } from "../../customers/timezone.js";
import { computeStockValuation } from "../../inventory/index.js";
import { lowStockCount, periodTotals, salesTimeSeries } from "../../reports/lib/raw.js";
import { fillDays, periods, type Periods } from "./periods.js";

const dec = (value: Prisma.Decimal | number | string | null | undefined) => new Prisma.Decimal(value ?? 0);
const money = (value: Prisma.Decimal | number | string | null | undefined) => dec(value).toFixed(2);
const count = (value: number): string => String(value);
const DAY = 86_400_000;

type Context = { tenant: TenantContext; window: Periods };
const range = (period: { start: Date; end: Date }) => ({ gte: period.start, lt: period.end });

async function productKpis({ tenant }: Context): Promise<OverviewKpi[]> {
  const businessId = tenant.businessId;
  const warehouseIds = tenant.scope?.warehouseIds;
  const warehouseFilter = warehouseIds
    ? Prisma.sql`AND sb."warehouse_id" = ANY(${warehouseIds}::uuid[])`
    : Prisma.empty;
  const [products, valuation, low, out] = await Promise.all([
    prisma.product.count({ where: { businessId, status: "ACTIVE" } }),
    computeStockValuation({ businessId, warehouseIds }),
    lowStockCount({ businessId, warehouseIds }),
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(DISTINCT sb."product_id")::bigint AS count
      FROM "stock_balances" sb JOIN "products" p ON p."id" = sb."product_id"
      WHERE sb."tenant_id" = ${businessId}::uuid AND p."status" = 'ACTIVE' AND p."track_stock" = true
        AND sb."quantity" <= 0 ${warehouseFilter}`,
  ]);
  return [
    { key: "products", value: count(products), previous: null, format: "count" },
    { key: "inventoryValue", value: valuation.totalValue.toFixed(2), previous: null, format: "money" },
    { key: "lowStock", value: count(low), previous: null, format: "count" },
    { key: "outOfStock", value: count(Number(out[0]?.count ?? 0n)), previous: null, format: "count" },
  ];
}

async function inventoryKpis({ tenant, window }: Context): Promise<OverviewKpi[]> {
  const businessId = tenant.businessId;
  const warehouseIds = tenant.scope?.warehouseIds;
  const soon = new Date(window.now.getTime() + 30 * DAY);
  const [valuation, low, expiring] = await Promise.all([
    computeStockValuation({ businessId, warehouseIds }),
    lowStockCount({ businessId, warehouseIds }),
    prisma.batch.count({
      where: {
        businessId,
        quantity: { gt: 0 },
        expiryDate: { gte: window.now, lt: soon },
        ...(warehouseIds ? { warehouseId: { in: warehouseIds } } : {}),
      },
    }),
  ]);
  return [
    { key: "stockQuantity", value: valuation.totalQuantity.toFixed(3), previous: null, format: "quantity" },
    { key: "inventoryValue", value: valuation.totalValue.toFixed(2), previous: null, format: "money" },
    { key: "lowStock", value: count(low), previous: null, format: "count" },
    { key: "expiringSoon", value: count(expiring), previous: null, format: "count" },
  ];
}

async function salesKpis({ tenant, window }: Context): Promise<OverviewKpi[]> {
  const businessId = tenant.businessId;
  const branchIds = tenant.scope?.branchIds;
  const branch = branchIds ? { branchId: { in: branchIds } } : {};
  const { current, previous } = window;
  const customersIn = async (period: { start: Date; end: Date }) =>
    (
      await prisma.sale.groupBy({
        by: ["customerId"],
        where: { businessId, status: "COMPLETED", customerId: { not: null }, soldAt: range(period), ...branch },
      })
    ).length;
  const [
    now,
    before,
    series,
    orders,
    ordersBefore,
    invoices,
    invoicesBefore,
    returns,
    returnsBefore,
    buyers,
    buyersBefore,
  ] = await Promise.all([
    periodTotals({ businessId, ...current, branchIds }),
    periodTotals({ businessId, ...previous, branchIds }),
    salesTimeSeries({ businessId, ...current, groupBy: "day", timeZone: window.timeZone, branchIds }),
    prisma.salesOrder.count({ where: { businessId, createdAt: range(current), ...branch } }),
    prisma.salesOrder.count({ where: { businessId, createdAt: range(previous), ...branch } }),
    prisma.invoice.count({
      where: { businessId, status: { not: "VOID" }, createdAt: range(current), ...(branchIds ? { sale: branch } : {}) },
    }),
    prisma.invoice.count({
      where: {
        businessId,
        status: { not: "VOID" },
        createdAt: range(previous),
        ...(branchIds ? { sale: branch } : {}),
      },
    }),
    prisma.salesReturn.count({
      where: { businessId, status: "COMPLETED", returnedAt: range(current), ...(branchIds ? { sale: branch } : {}) },
    }),
    prisma.salesReturn.count({
      where: { businessId, status: "COMPLETED", returnedAt: range(previous), ...(branchIds ? { sale: branch } : {}) },
    }),
    customersIn(current),
    customersIn(previous),
  ]);
  const net = (row: typeof now) => dec(row.sales_total).minus(dec(row.returns_total));
  return [
    {
      key: "sales",
      value: money(net(now)),
      previous: money(net(before)),
      format: "money",
      series: fillDays(
        window,
        series,
        (row) => row.bucket,
        (row) => Number(row.revenue),
      ),
    },
    { key: "orders", value: count(orders), previous: count(ordersBefore), format: "count" },
    { key: "invoices", value: count(invoices), previous: count(invoicesBefore), format: "count" },
    { key: "returns", value: count(returns), previous: count(returnsBefore), format: "count" },
    { key: "buyers", value: count(buyers), previous: count(buyersBefore), format: "count" },
  ];
}

async function purchaseKpis({ tenant, window }: Context): Promise<OverviewKpi[]> {
  const businessId = tenant.businessId;
  const { current, previous } = window;
  const total = (period: { start: Date; end: Date }) =>
    prisma.purchase.aggregate({
      where: { businessId, status: "COMPLETED", receivedAt: range(period) },
      _sum: { totalAmount: true },
      _count: true,
    });
  const paid = (period: { start: Date; end: Date }) =>
    prisma.supplierPayment.aggregate({ where: { businessId, paidAt: range(period) }, _sum: { amount: true } });
  const orders = (period: { start: Date; end: Date }) =>
    prisma.purchaseOrder.count({ where: { businessId, status: { not: "CANCELLED" }, createdAt: range(period) } });
  const [now, before, ordersNow, ordersBefore, paidNow, paidBefore] = await Promise.all([
    total(current),
    total(previous),
    orders(current),
    orders(previous),
    paid(current),
    paid(previous),
  ]);
  return [
    { key: "purchases", value: money(now._sum.totalAmount), previous: money(before._sum.totalAmount), format: "money" },
    { key: "purchaseOrders", value: count(ordersNow), previous: count(ordersBefore), format: "count" },
    { key: "goodsReceipts", value: count(now._count), previous: count(before._count), format: "count" },
    {
      key: "supplierPayments",
      value: money(paidNow._sum.amount),
      previous: money(paidBefore._sum.amount),
      format: "money",
    },
  ];
}

async function customerKpis({ tenant, window }: Context): Promise<OverviewKpi[]> {
  const businessId = tenant.businessId;
  const branchIds = tenant.scope?.branchIds;
  const branch = branchIds ? { branchId: { in: branchIds } } : {};
  const debtScope = branchIds ? { invoice: { sale: branch } } : {};
  const { current, previous } = window;
  const active = async (period: { start: Date; end: Date }) =>
    (
      await prisma.sale.groupBy({
        by: ["customerId"],
        where: { businessId, status: "COMPLETED", customerId: { not: null }, soldAt: range(period), ...branch },
      })
    ).length;
  const customerSales = (period: { start: Date; end: Date }) =>
    prisma.sale.aggregate({
      where: { businessId, status: "COMPLETED", customerId: { not: null }, soldAt: range(period), ...branch },
      _sum: { totalAmount: true },
    });
  const [total, totalBefore, activeNow, activeBefore, debts, salesNow, salesBefore] = await Promise.all([
    prisma.customer.count({ where: { businessId, status: "ACTIVE" } }),
    prisma.customer.count({ where: { businessId, status: "ACTIVE", createdAt: { lt: current.start } } }),
    active(current),
    active(previous),
    prisma.customerDebt.aggregate({
      where: { businessId, ...openOutstandingDebtWhere(), ...debtScope },
      _sum: { outstandingAmount: true },
    }),
    customerSales(current),
    customerSales(previous),
  ]);
  return [
    { key: "customers", value: count(total), previous: count(totalBefore), format: "count" },
    { key: "activeCustomers", value: count(activeNow), previous: count(activeBefore), format: "count" },
    { key: "receivables", value: money(debts._sum.outstandingAmount), previous: null, format: "money" },
    {
      key: "customerSales",
      value: money(salesNow._sum.totalAmount),
      previous: money(salesBefore._sum.totalAmount),
      format: "money",
    },
  ];
}

async function employeeKpis({ tenant }: Context): Promise<OverviewKpi[]> {
  const businessId = tenant.businessId;
  const [byStatus, roles, branches] = await Promise.all([
    prisma.employee.groupBy({ by: ["employmentStatus"], where: { businessId }, _count: true }),
    prisma.role.count({ where: { businessId } }),
    prisma.branch.count({ where: { businessId } }),
  ]);
  const of = (status: string) => byStatus.find((row) => row.employmentStatus === status)?._count ?? 0;
  const total = byStatus
    .filter((row) => row.employmentStatus !== "TERMINATED")
    .reduce((sum, row) => sum + row._count, 0);
  return [
    { key: "employees", value: count(total), previous: null, format: "count" },
    { key: "activeEmployees", value: count(of("ACTIVE")), previous: null, format: "count" },
    { key: "onLeave", value: count(of("ON_LEAVE")), previous: null, format: "count" },
    { key: "roles", value: count(roles), previous: null, format: "count" },
    { key: "branches", value: count(branches), previous: null, format: "count" },
  ];
}

/** From the posted ledger: the figures in the accounting reports. */
async function financeKpis({ tenant, window }: Context): Promise<OverviewKpi[]> {
  const businessId = tenant.businessId;
  // Like the accounting reports: post what is waiting first, so the cards match them.
  await syncLedger(
    { businessId, userId: tenant.membership.userId, ipAddress: null, permissions: tenant.permissions },
    200,
  );
  const [now, before, balances, cashAccounts] = await Promise.all([
    accountTotals(businessId, window.current),
    accountTotals(businessId, window.previous),
    accountTotals(businessId, { end: window.now }),
    prisma.paymentAccount.findMany({ where: { businessId }, select: { accountId: true } }),
  ]);
  const pl = profitAndLoss(now);
  const plBefore = profitAndLoss(before);
  const cashIds = new Set(cashAccounts.map((row) => row.accountId));
  const balanceOf = (match: (row: (typeof balances)[number]) => boolean) =>
    balances
      .filter(match)
      .reduce((sum, row) => sum.plus(normalBalance(row.type, row.debit, row.credit)), new Prisma.Decimal(0));
  const expenses = (value: typeof pl) => value.costOfSales.total.plus(value.expenses.total);
  return [
    { key: "income", value: money(pl.income.total), previous: money(plBefore.income.total), format: "money" },
    { key: "expenses", value: money(expenses(pl)), previous: money(expenses(plBefore)), format: "money" },
    { key: "netProfit", value: money(pl.netProfit), previous: money(plBefore.netProfit), format: "money" },
    {
      key: "receivables",
      value: money(balanceOf((row) => row.systemKey === "ACCOUNTS_RECEIVABLE")),
      previous: null,
      format: "money",
    },
    {
      key: "payables",
      value: money(balanceOf((row) => row.systemKey === "ACCOUNTS_PAYABLE")),
      previous: null,
      format: "money",
    },
    {
      key: "cash",
      value: money(
        balanceOf(
          (row) => ["CASH", "BANK", "MOBILE_MONEY"].includes(row.systemKey ?? "") || cashIds.has(row.accountId),
        ),
      ),
      previous: null,
      format: "money",
    },
  ];
}

const BUILDERS: Record<OverviewModule, (context: Context) => Promise<OverviewKpi[]>> = {
  products: productKpis,
  inventory: inventoryKpis,
  sales: salesKpis,
  purchases: purchaseKpis,
  customers: customerKpis,
  employees: employeeKpis,
  finance: financeKpis,
};

/** The headline cards of one module page, for the last `days` days against the equal stretch before. */
export async function moduleKpis(tenant: TenantContext, module: OverviewModule, days: number) {
  const timeZone = await resolveBusinessTimezone(tenant.businessId);
  return BUILDERS[module]({ tenant, window: periods(days, timeZone) });
}
