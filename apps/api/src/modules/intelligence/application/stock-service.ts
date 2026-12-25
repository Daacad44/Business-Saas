import { forecastDemand, reorderAdvice } from "@daljir/database";
import type { ProductForecast, ReorderRecommendation } from "@daljir/types";
import { assertWarehouseAccess } from "../../../lib/access-scope.js";
import { prisma } from "../../../lib/prisma.js";
import type { TenantContext } from "../../../types/express.js";
import { resolveBusinessTimezone } from "../../customers/timezone.js";
import {
  dailyUnits,
  lastPurchases,
  onOrder,
  toSeries,
  weekdayOf,
  type DemandRow,
} from "../infrastructure/demand-queries.js";

function warehousesFor(tenant: TenantContext, warehouseId?: string) {
  if (warehouseId) {
    assertWarehouseAccess(warehouseId, tenant.scope);
    return [warehouseId];
  }
  return tenant.scope?.warehouseIds;
}

/** Demand forecast per product, from the last 56 days of sales net of returns. */
export async function forecasts(
  tenant: TenantContext,
  query: { horizon: number; warehouseId?: string; search?: string; page: number; pageSize: number },
) {
  const timeZone = await resolveBusinessTimezone(tenant.businessId);
  const warehouseIds = warehousesFor(tenant, query.warehouseId);
  const demand = await dailyUnits({ businessId: tenant.businessId, timeZone, warehouseIds });
  const byProduct = new Map<string, DemandRow[]>();
  for (const row of demand.rows) byProduct.set(row.productId, [...(byProduct.get(row.productId) ?? []), row]);

  const products = await prisma.product.findMany({
    where: {
      businessId: tenant.businessId,
      id: { in: [...byProduct.keys()] },
      ...(query.search ? { name: { contains: query.search, mode: "insensitive" } } : {}),
    },
    select: { id: true, sku: true, name: true },
  });
  const firstWeekday = weekdayOf(demand.firstDay);
  const rows: ProductForecast[] = products.map((product) => {
    const history = toSeries(byProduct.get(product.id) ?? [], demand.firstDay, demand.days);
    const forecast = forecastDemand(history, firstWeekday, query.horizon);
    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      history,
      dailyAverage: forecast.dailyAverage,
      total: forecast.total,
      daily: forecast.daily,
      confidence: forecast.confidence,
      activeDays: forecast.activeDays,
    };
  });
  rows.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const start = (query.page - 1) * query.pageSize;
  return { rows: rows.slice(start, start + query.pageSize), total: rows.length };
}

/**
 * What to order, per product and warehouse: demand forecast, stock on hand
 * and on order, safety stock for the lead time, and the last supplier and
 * cost. Advice only: ordering is a separate, confirmed step.
 */
export async function reorderRecommendations(
  tenant: TenantContext,
  query: { warehouseId?: string; leadTimeDays: number; coverDays: number; all: boolean },
): Promise<ReorderRecommendation[]> {
  const timeZone = await resolveBusinessTimezone(tenant.businessId);
  const warehouseIds = warehousesFor(tenant, query.warehouseId);
  const [demand, levels, ordered] = await Promise.all([
    dailyUnits({ businessId: tenant.businessId, timeZone, warehouseIds }),
    prisma.stockLevel.findMany({
      where: {
        businessId: tenant.businessId,
        variantId: null,
        product: { trackStock: true, status: "ACTIVE" },
        ...(warehouseIds ? { warehouseId: { in: warehouseIds } } : {}),
      },
      include: {
        product: { select: { id: true, sku: true, name: true, costPrice: true, lowStockThreshold: true } },
        warehouse: { select: { id: true, name: true } },
      },
    }),
    onOrder(tenant.businessId, warehouseIds),
  ]);
  const series = new Map<string, DemandRow[]>();
  for (const row of demand.rows) {
    const key = `${row.productId}:${row.warehouseId}`;
    series.set(key, [...(series.get(key) ?? []), row]);
  }
  const firstWeekday = weekdayOf(demand.firstDay);
  const suppliers = await lastPurchases(tenant.businessId, [...new Set(levels.map((level) => level.productId))]);

  const rows: ReorderRecommendation[] = levels.map((level) => {
    const key = `${level.productId}:${level.warehouseId}`;
    const forecast = forecastDemand(toSeries(series.get(key) ?? [], demand.firstDay, demand.days), firstWeekday, 14);
    const available = Number(level.quantity.minus(level.reservedQuantity));
    const minimum = level.reorderLevel ?? level.product.lowStockThreshold;
    const advice = reorderAdvice({
      available,
      onOrder: ordered.get(key) ?? 0,
      dailyDemand: forecast.dailyAverage,
      dailyStdDev: forecast.dailyStdDev,
      leadTimeDays: query.leadTimeDays,
      coverDays: query.coverDays,
      minimum: minimum ? Number(minimum) : null,
    });
    const supplier = suppliers.get(level.productId);
    return {
      productId: level.productId,
      sku: level.product.sku,
      name: level.product.name,
      warehouseId: level.warehouseId,
      warehouseName: level.warehouse.name,
      available,
      onOrder: ordered.get(key) ?? 0,
      dailyDemand: forecast.dailyAverage,
      ...advice,
      confidence: forecast.confidence,
      supplierId: supplier?.supplierId ?? null,
      supplierName: supplier?.supplierName ?? null,
      unitCost: supplier?.unitCost ?? level.product.costPrice.toFixed(2),
    };
  });
  const order = { OUT: 0, HIGH: 1, MEDIUM: 2, OK: 3 } as const;
  return rows
    .filter((row) => query.all || row.suggestedQuantity > 0 || row.risk !== "OK")
    .sort((a, b) => order[a.risk] - order[b.risk] || (a.daysOfCover ?? 9e9) - (b.daysOfCover ?? 9e9));
}
