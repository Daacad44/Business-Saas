import { Prisma } from "@daljir/database";
import type { DashboardOverview, OverviewKpi, PermissionKey } from "@daljir/types";
import { prisma } from "../../../lib/prisma.js";
import type { TenantContext } from "../../../types/express.js";
import { openOutstandingDebtWhere, resolveBusinessTimezone } from "../../customers/timezone.js";
import { computeStockValuation } from "../../inventory/index.js";
import { lowStockRows, periodTotals, profitTimeSeries, salesTimeSeries } from "../../reports/lib/raw.js";
import { fillDays, periods } from "./periods.js";

const dec = (value: Prisma.Decimal | number | string | null | undefined) => new Prisma.Decimal(value ?? 0);
const money = (value: Prisma.Decimal | number | string | null | undefined) => dec(value).toFixed(2);

type Viewer = { tenant: TenantContext; permissions: ReadonlySet<PermissionKey> };

/** Expenses booked in a period: whole-business figures, so only for members without branch limits. */
async function expensesTotal(businessId: string, start: Date, end: Date) {
  const result = await prisma.expense.aggregate({
    where: { businessId, expenseDate: { gte: start, lt: end } },
    _sum: { amount: true },
  });
  return dec(result._sum.amount);
}

async function primaryImages(businessId: string, productIds: string[]) {
  if (!productIds.length) return new Map<string, string>();
  const rows = await prisma.productImage.findMany({
    where: { businessId, productId: { in: productIds } },
    orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }],
    select: { productId: true, url: true },
  });
  const images = new Map<string, string>();
  for (const row of rows) if (!images.has(row.productId)) images.set(row.productId, row.url);
  return images;
}

/**
 * Everything the dashboard shows, in one call, for the last `days` days.
 * Branch and warehouse limits apply to every figure; whole-business figures
 * (net profit after expenses) are replaced by gross profit for limited members.
 */
export async function dashboardOverview(viewer: Viewer, days: number): Promise<DashboardOverview> {
  const { tenant, permissions } = viewer;
  const businessId = tenant.businessId;
  const branchIds = tenant.scope?.branchIds;
  const warehouseIds = tenant.scope?.warehouseIds;
  const wholeBusiness = tenant.scope === null;
  const timeZone = await resolveBusinessTimezone(businessId);
  const window = periods(days, timeZone);
  const { current, previous } = window;
  const debtScope = branchIds ? { invoice: { sale: { branchId: { in: branchIds } } } } : {};
  const saleScope = branchIds ? Prisma.sql`AND s."branch_id" = ANY(${branchIds}::uuid[])` : Prisma.empty;

  const [
    now,
    before,
    salesSeries,
    profitSeries,
    valuation,
    productCount,
    receivables,
    lowStock,
    expensesNow,
    expensesBefore,
  ] = await Promise.all([
    periodTotals({ businessId, start: current.start, end: current.end, branchIds }),
    periodTotals({ businessId, start: previous.start, end: previous.end, branchIds }),
    salesTimeSeries({ businessId, start: current.start, end: current.end, groupBy: "day", timeZone, branchIds }),
    profitTimeSeries({ businessId, start: current.start, end: current.end, groupBy: "day", timeZone, branchIds }),
    computeStockValuation({ businessId, warehouseIds }),
    prisma.product.count({ where: { businessId, status: "ACTIVE" } }),
    prisma.customerDebt.aggregate({
      where: { businessId, ...openOutstandingDebtWhere(), ...debtScope },
      _sum: { outstandingAmount: true },
    }),
    lowStockRows({ businessId, warehouseIds, skip: 0, take: 5 }),
    wholeBusiness ? expensesTotal(businessId, current.start, current.end) : Promise.resolve(null),
    wholeBusiness ? expensesTotal(businessId, previous.start, previous.end) : Promise.resolve(null),
  ]);

  const netSales = (row: typeof now) => dec(row.sales_total).minus(dec(row.returns_total));
  const sales = fillDays(
    window,
    salesSeries,
    (row) => row.bucket,
    (row) => Number(row.revenue),
  );
  const profit = fillDays(
    window,
    profitSeries,
    (row) => row.bucket,
    (row) => Number(row.revenue) - Number(row.cost),
  );
  const profitNow = expensesNow ? dec(now.gross_profit).minus(expensesNow) : dec(now.gross_profit);
  const profitBefore = expensesBefore ? dec(before.gross_profit).minus(expensesBefore) : dec(before.gross_profit);

  const kpis: OverviewKpi[] = [
    { key: "sales", value: money(netSales(now)), previous: money(netSales(before)), format: "money", series: sales },
    { key: "products", value: String(productCount), previous: null, format: "count" },
    { key: "inventoryValue", value: valuation.totalValue.toFixed(2), previous: null, format: "money" },
    {
      key: "receivables",
      value: money(receivables._sum.outstandingAmount),
      previous: null,
      format: "money",
    },
    {
      key: wholeBusiness ? "netProfit" : "grossProfit",
      value: money(profitNow),
      previous: money(profitBefore),
      format: "money",
      series: profit,
    },
  ];

  const [categories, top] = await Promise.all([
    prisma.$queryRaw<Array<{ name: string | null; amount: Prisma.Decimal }>>`
      SELECT c."name" AS name, SUM(si."total_amount") AS amount
      FROM "sale_items" si
      JOIN "sales" s ON s."id" = si."sale_id"
      JOIN "products" p ON p."id" = si."product_id"
      LEFT JOIN "product_categories" c ON c."id" = p."category_id"
      WHERE si."tenant_id" = ${businessId}::uuid AND s."status" = 'COMPLETED'
        AND s."sold_at" >= ${current.start} AND s."sold_at" < ${current.end} ${saleScope}
      GROUP BY c."name"
      ORDER BY amount DESC`,
    prisma.$queryRaw<Array<{ product_id: string; name: string; quantity: Prisma.Decimal; revenue: Prisma.Decimal }>>`
      SELECT si."product_id", p."name", SUM(si."quantity") AS quantity, SUM(si."total_amount") AS revenue
      FROM "sale_items" si
      JOIN "sales" s ON s."id" = si."sale_id"
      JOIN "products" p ON p."id" = si."product_id"
      WHERE si."tenant_id" = ${businessId}::uuid AND s."status" = 'COMPLETED'
        AND s."sold_at" >= ${current.start} AND s."sold_at" < ${current.end} ${saleScope}
      GROUP BY si."product_id", p."name"
      ORDER BY quantity DESC, revenue DESC
      LIMIT 5`,
  ]);

  // The four biggest categories, the rest together.
  const named = categories.map((row) => ({ name: row.name ?? "", amount: dec(row.amount) }));
  const salesByCategory = named.slice(0, 4).map((row) => ({ name: row.name, amount: money(row.amount) }));
  const rest = named.slice(4).reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
  if (!rest.isZero()) salesByCategory.push({ name: "", amount: money(rest) });

  const productIds = [...new Set([...lowStock.map((row) => row.product_id), ...top.map((row) => row.product_id)])];
  const [images, skus] = await Promise.all([
    primaryImages(businessId, productIds),
    prisma.product.findMany({ where: { businessId, id: { in: productIds } }, select: { id: true, sku: true } }),
  ]);
  const skuOf = new Map(skus.map((row) => [row.id, row.sku ?? ""]));

  return {
    days,
    firstDay: window.firstDay,
    kpis,
    dailySales: window.dayKeys.map((day, index) => ({
      day,
      sales: sales[index]!.toFixed(2),
      profit: profit[index]!.toFixed(2),
    })),
    salesByCategory,
    lowStock: lowStock.map((row) => ({
      productId: row.product_id,
      name: row.variant_name ? `${row.product_name} — ${row.variant_name}` : row.product_name,
      sku: skuOf.get(row.product_id) ?? "",
      quantity: dec(row.quantity).toFixed(3),
      threshold: dec(row.threshold).toFixed(3),
      imageUrl: images.get(row.product_id) ?? null,
    })),
    topSelling: top.map((row) => ({
      productId: row.product_id,
      name: row.name,
      quantity: dec(row.quantity).toFixed(3),
      revenue: money(row.revenue),
      imageUrl: images.get(row.product_id) ?? null,
    })),
    recent: await recentActivity(businessId, permissions, branchIds, warehouseIds),
  };
}

/** The latest sales, goods received and new customers the member may see, newest first. */
async function recentActivity(
  businessId: string,
  permissions: ReadonlySet<PermissionKey>,
  branchIds: string[] | undefined,
  warehouseIds: string[] | undefined,
): Promise<DashboardOverview["recent"]> {
  const take = 6;
  const [sales, purchases, customers] = await Promise.all([
    permissions.has("sales.read")
      ? prisma.sale.findMany({
          where: { businessId, status: "COMPLETED", ...(branchIds ? { branchId: { in: branchIds } } : {}) },
          orderBy: { soldAt: "desc" },
          take,
          select: { id: true, saleNumber: true, totalAmount: true, soldAt: true },
        })
      : [],
    permissions.has("purchases.read")
      ? prisma.purchase.findMany({
          where: { businessId, status: "COMPLETED", ...(warehouseIds ? { warehouseId: { in: warehouseIds } } : {}) },
          orderBy: { receivedAt: "desc" },
          take,
          select: { id: true, purchaseNumber: true, totalAmount: true, receivedAt: true },
        })
      : [],
    permissions.has("customers.read")
      ? prisma.customer.findMany({
          where: { businessId },
          orderBy: { createdAt: "desc" },
          take,
          select: { id: true, fullName: true, createdAt: true },
        })
      : [],
  ]);
  return [
    ...sales.map((row) => ({
      type: "sale" as const,
      id: row.id,
      title: row.saleNumber,
      amount: money(row.totalAmount),
      at: row.soldAt.toISOString(),
    })),
    ...purchases.map((row) => ({
      type: "purchase" as const,
      id: row.id,
      title: row.purchaseNumber,
      amount: money(row.totalAmount),
      at: row.receivedAt.toISOString(),
    })),
    ...customers.map((row) => ({
      type: "customer" as const,
      id: row.id,
      title: row.fullName,
      amount: null,
      at: row.createdAt.toISOString(),
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, take);
}
