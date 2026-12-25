import { Prisma } from "@daljir/database";
import type { PermissionKey } from "@daljir/types";
import { prisma } from "../../../lib/prisma.js";
import type { TenantContext } from "../../../types/express.js";
import { resolveBusinessTimezone } from "../../customers/timezone.js";
import { listFindings } from "../../intelligence/application/findings-service.js";
import { salesInsights } from "../../intelligence/application/insights-service.js";
import { forecasts, reorderRecommendations } from "../../intelligence/application/stock-service.js";
import { dayStart } from "../../reports/lib/date-range.js";
import { periodTotals, profitByProductRows } from "../../reports/lib/raw.js";

export type ToolContext = { tenant: TenantContext; userId: string };

/**
 * The assistant's only way to see data. Every tool is read-only, runs as the
 * person asking (their permissions and branch limits), and returns figures
 * already computed by the same code as the reports. The one tool that leads
 * to a change, `propose_purchase_order`, only prepares a proposal that a
 * person must confirm.
 */
export type Tool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  permissions: PermissionKey[];
  /** Covers the whole business: not for members limited to some branches. */
  wholeBusiness?: boolean;
  run: (context: ToolContext, input: Record<string, unknown>) => Promise<unknown>;
};

export class ToolDenied extends Error {}

const DAY = 86_400_000;
const PERIODS = ["today", "yesterday", "last_7_days", "last_30_days", "this_month"] as const;
type Period = (typeof PERIODS)[number];

async function periodRange(businessId: string, period: Period) {
  const timeZone = await resolveBusinessTimezone(businessId);
  const now = new Date();
  const today = dayStart(now, timeZone);
  const back = (days: number) => dayStart(new Date(today.getTime() - days * DAY + DAY / 2), timeZone);
  switch (period) {
    case "today":
      return { start: today, end: now };
    case "yesterday":
      return { start: back(1), end: today };
    case "last_7_days":
      return { start: back(6), end: now };
    case "last_30_days":
      return { start: back(29), end: now };
    case "this_month": {
      const local = new Intl.DateTimeFormat("en-CA", { timeZone, day: "numeric" }).format(now);
      return { start: back(Number(local) - 1), end: now };
    }
  }
}

const period = (value: unknown): Period => (PERIODS.includes(value as Period) ? (value as Period) : "last_7_days");
const limit = (value: unknown, max: number, fallback: number) =>
  Math.min(max, Math.max(1, Number.isFinite(Number(value)) ? Math.floor(Number(value)) : fallback));

export const TOOLS: Tool[] = [
  {
    name: "sales_summary",
    description:
      "Sales for a period: money taken (tax included), returns, net sales, gross profit, number of sales and average basket.",
    inputSchema: {
      type: "object",
      properties: { period: { type: "string", enum: [...PERIODS] } },
      required: ["period"],
    },
    permissions: ["reports.read"],
    async run({ tenant }, input) {
      const chosen = period(input.period);
      const { start, end } = await periodRange(tenant.businessId, chosen);
      const totals = await periodTotals({
        businessId: tenant.businessId,
        start,
        end,
        branchIds: tenant.scope?.branchIds,
      });
      const count = Number(totals.transaction_count);
      const revenue = new Prisma.Decimal(totals.sales_total);
      return {
        period: chosen,
        from: start.toISOString(),
        to: end.toISOString(),
        revenue: revenue.toFixed(2),
        returns: new Prisma.Decimal(totals.returns_total).toFixed(2),
        netSales: revenue.minus(totals.returns_total).toFixed(2),
        grossProfit: new Prisma.Decimal(totals.gross_profit).toFixed(2),
        sales: count,
        averageBasket: count ? revenue.dividedBy(count).toFixed(2) : "0.00",
      };
    },
  },
  {
    name: "sales_trends",
    description:
      "Compares the last 7 or 30 days with the period before: change in net sales and profit, products rising and falling, busiest weekday and hour.",
    inputSchema: { type: "object", properties: { days: { type: "integer", enum: [7, 30] } } },
    permissions: ["reports.read"],
    async run({ tenant }, input) {
      const insights = await salesInsights(tenant, Number(input.days) === 30 ? 30 : 7);
      return {
        days: insights.days,
        current: insights.current,
        previous: insights.previous,
        changePercent: insights.changePercent,
        rising: insights.rising.slice(0, 3),
        falling: insights.falling.slice(0, 3),
        highlights: insights.highlights,
      };
    },
  },
  {
    name: "top_products",
    description: "Best-selling products for a period, by revenue, with quantity and gross profit.",
    inputSchema: {
      type: "object",
      properties: {
        period: { type: "string", enum: [...PERIODS] },
        limit: { type: "integer", minimum: 1, maximum: 20 },
      },
    },
    permissions: ["reports.read"],
    async run({ tenant }, input) {
      const chosen = period(input.period);
      const { start, end } = await periodRange(tenant.businessId, chosen);
      const rows = await profitByProductRows({
        businessId: tenant.businessId,
        start,
        end,
        branchIds: tenant.scope?.branchIds,
        skip: 0,
        take: limit(input.limit, 20, 5),
      });
      return {
        period: chosen,
        products: rows.map((row) => ({
          name: row.product_name,
          quantity: Number(row.quantity),
          revenue: new Prisma.Decimal(row.revenue).toFixed(2),
          grossProfit: new Prisma.Decimal(row.revenue).minus(row.cost).toFixed(2),
        })),
      };
    },
  },
  {
    name: "reorder_advice",
    description:
      "Products at risk of running out and how many to order, per warehouse, from the demand forecast, stock on hand and on order.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 30 },
        leadTimeDays: { type: "integer", minimum: 1, maximum: 120 },
      },
    },
    permissions: ["inventory.read"],
    async run({ tenant }, input) {
      const rows = await reorderRecommendations(tenant, {
        leadTimeDays: limit(input.leadTimeDays, 120, 7),
        coverDays: 14,
        all: false,
      });
      return {
        leadTimeDays: limit(input.leadTimeDays, 120, 7),
        count: rows.length,
        items: rows.slice(0, limit(input.limit, 30, 10)).map((row) => ({
          product: row.name,
          sku: row.sku,
          warehouse: row.warehouseName,
          available: row.available,
          onOrder: row.onOrder,
          dailyDemand: row.dailyDemand,
          daysOfCover: row.daysOfCover,
          suggestedQuantity: row.suggestedQuantity,
          risk: row.risk,
          supplier: row.supplierName,
        })),
      };
    },
  },
  {
    name: "demand_forecast",
    description:
      "Expected units sold per day and in total over the next days, for products (optionally matching a name).",
    inputSchema: {
      type: "object",
      properties: {
        product: { type: "string", description: "Part of a product name" },
        horizonDays: { type: "integer", minimum: 7, maximum: 60 },
      },
    },
    permissions: ["inventory.read"],
    async run({ tenant }, input) {
      const horizon = limit(input.horizonDays, 60, 14);
      const result = await forecasts(tenant, {
        horizon: Math.max(7, horizon),
        search:
          typeof input.product === "string" && input.product.trim() ? input.product.trim().slice(0, 100) : undefined,
        page: 1,
        pageSize: 10,
      });
      return {
        horizonDays: Math.max(7, horizon),
        products: result.rows.map((row) => ({
          name: row.name,
          dailyAverage: row.dailyAverage,
          total: row.total,
          confidence: row.confidence,
        })),
      };
    },
  },
  {
    name: "open_findings",
    description:
      "Unusual things found and not yet reviewed: revenue spikes or drops, big discounts, sales below cost, voids, stock write-offs, cash drawer differences.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 20 } } },
    permissions: ["reports.read"],
    async run({ tenant }, input) {
      const { rows, total } = await listFindings(tenant, {
        status: "OPEN",
        page: 1,
        pageSize: limit(input.limit, 20, 10),
      });
      return {
        open: total,
        findings: rows.map((row) => ({
          kind: row.kind,
          severity: row.severity,
          day: row.day,
          branch: row.branchName,
          metrics: row.metrics,
        })),
      };
    },
  },
  {
    name: "receivables_summary",
    description:
      "What customers owe: total outstanding, overdue amount and count, and the largest balances (names only).",
    inputSchema: { type: "object", properties: {} },
    permissions: ["debts.read"],
    wholeBusiness: true,
    async run({ tenant }) {
      const now = new Date();
      const open = {
        businessId: tenant.businessId,
        status: { notIn: ["PAID", "CANCELLED"] as Array<"PAID" | "CANCELLED"> },
      };
      const [all, overdue, top] = await Promise.all([
        prisma.customerDebt.aggregate({ where: open, _sum: { outstandingAmount: true }, _count: true }),
        prisma.customerDebt.aggregate({
          where: { ...open, dueDate: { lt: now } },
          _sum: { outstandingAmount: true },
          _count: true,
        }),
        prisma.customer.findMany({
          where: { businessId: tenant.businessId, currentBalance: { gt: 0 } },
          orderBy: { currentBalance: "desc" },
          take: 5,
          select: { fullName: true, currentBalance: true },
        }),
      ]);
      return {
        outstanding: (all._sum.outstandingAmount ?? new Prisma.Decimal(0)).toFixed(2),
        openDebts: all._count,
        overdue: (overdue._sum.outstandingAmount ?? new Prisma.Decimal(0)).toFixed(2),
        overdueDebts: overdue._count,
        largest: top.map((row) => ({ customer: row.fullName, balance: row.currentBalance.toFixed(2) })),
      };
    },
  },
  {
    name: "propose_purchase_order",
    description:
      "Prepares (does NOT create) a draft purchase order from the reorder advice, for one supplier and warehouse. The person must press Confirm before anything is created.",
    inputSchema: {
      type: "object",
      properties: { warehouse: { type: "string", description: "Warehouse name, optional" } },
    },
    permissions: ["inventory.read", "purchases.create"],
    async run({ tenant }, input) {
      const rows = (await reorderRecommendations(tenant, { leadTimeDays: 7, coverDays: 14, all: false })).filter(
        (row) => row.suggestedQuantity > 0 && row.supplierId,
      );
      const wanted = typeof input.warehouse === "string" ? input.warehouse.toLowerCase().trim() : "";
      const pool = wanted ? rows.filter((row) => row.warehouseName.toLowerCase().includes(wanted)) : rows;
      if (pool.length === 0)
        return { proposal: null, reason: "Nothing needs ordering from a known supplier right now." };
      // The supplier and warehouse with the most to order.
      const groups = new Map<string, typeof pool>();
      for (const row of pool)
        groups.set(`${row.supplierId}:${row.warehouseId}`, [
          ...(groups.get(`${row.supplierId}:${row.warehouseId}`) ?? []),
          row,
        ]);
      const [, items] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)[0]!;
      const first = items[0]!;
      const payload = {
        supplierId: first.supplierId!,
        supplierName: first.supplierName,
        warehouseId: first.warehouseId,
        warehouseName: first.warehouseName,
        items: items.slice(0, 50).map((row) => ({
          productId: row.productId,
          name: row.name,
          quantity: row.suggestedQuantity,
          unitCost: Number(row.unitCost) > 0 ? Number(row.unitCost) : 0.01,
        })),
      };
      const total = payload.items.reduce((sum, item) => sum + item.quantity * item.unitCost, 0);
      return { proposal: { kind: "PURCHASE_ORDER", payload, estimatedTotal: total.toFixed(2) } };
    },
  },
];

/** The tools this person may use. */
export function toolsFor(tenant: TenantContext) {
  return TOOLS.filter(
    (tool) =>
      tool.permissions.every((key) => tenant.permissions.includes(key)) && !(tool.wholeBusiness && tenant.scope),
  );
}

export async function runTool(context: ToolContext, name: string, input: Record<string, unknown>) {
  const tool = toolsFor(context.tenant).find((candidate) => candidate.name === name);
  if (!tool) throw new ToolDenied(`Tool ${name} is not available to this user`);
  return tool.run(context, input ?? {});
}
