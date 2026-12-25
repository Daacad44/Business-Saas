import {
  reportExpiringBatchesQuerySchema,
  reportLowStockQuerySchema,
  reportSlowMovingQuerySchema,
  reportStockMovementSummaryQuerySchema,
  reportInventoryValuationQuerySchema,
} from "@daljir/validation";
import type { Request, Response } from "express";
import { computeStockValuation } from "../inventory/index.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";
import { qtyStr } from "./lib/decimal.js";
import { resolveRange } from "./lib/date-range.js";
import { paginate, paginationMeta } from "./lib/pagination.js";
import { lowStockCount, lowStockRows } from "./lib/raw.js";
import { assertTenant } from "./lib/tenant.js";
import { parseReportQuery } from "./lib/validate.js";
import { reportWarehouses } from "../../lib/access-scope.js";

/** A filter for the warehouses a report may cover; nothing when unrestricted. */
function inWarehouses(warehouseIds: string[] | undefined) {
  return warehouseIds ? { warehouseId: { in: warehouseIds } } : {};
}

const DEFAULT_MOVEMENT_RANGE_DAYS = 30;

/**
 * Delegates the actual valuation aggregation to
 * `inventory/valuation.service.ts` (the same function backing
 * `GET /inventory/stock-levels/valuation`) so the two endpoints can never
 * diverge. See that module for the rounding-at-the-boundary rationale;
 * `.toFixed(2)`/`.toFixed(3)` are applied here, once, on the already
 * fully-aggregated `Prisma.Decimal` totals — never on intermediate
 * per-line or per-warehouse values.
 */
export async function getInventoryValuation(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const query = parseReportQuery(reportInventoryValuationQuerySchema, req.query);

  const { totalValue, totalQuantity, byWarehouse } = await computeStockValuation({
    businessId: tenant.businessId,
    warehouseIds: reportWarehouses(req, query.warehouseId),
  });
  const paged = byWarehouse.slice((query.page - 1) * query.limit, (query.page - 1) * query.limit + query.limit);

  return sendData(
    res,
    {
      totalValuation: totalValue.toFixed(2),
      totalQuantity: totalQuantity.toFixed(3),
      byWarehouse: paged.map((row) => ({
        warehouseId: row.warehouseId,
        warehouseName: row.warehouseName,
        quantity: row.quantity.toFixed(3),
        valuation: row.valuation.toFixed(2),
      })),
    },
    200,
    paginationMeta(query.page, query.limit, byWarehouse.length),
  );
}

export async function getStockMovementSummary(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const query = parseReportQuery(reportStockMovementSummaryQuerySchema, req.query);
  const { start, end } = resolveRange(query.startDate, query.endDate, DEFAULT_MOVEMENT_RANGE_DAYS);

  const grouped = await prisma.stockMovement.groupBy({
    by: ["type"],
    where: {
      businessId: tenant.businessId,
      createdAt: { gte: start, lt: end },
      ...inWarehouses(reportWarehouses(req, query.warehouseId)),
    },
    _sum: { quantity: true },
    _count: true,
  });

  return sendData(res, {
    range: { startDate: start.toISOString(), endDate: end.toISOString() },
    byType: grouped.map((row) => ({
      type: row.type,
      quantity: qtyStr(row._sum.quantity),
      movementCount: row._count,
    })),
  });
}

export async function getLowStock(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const query = parseReportQuery(reportLowStockQuerySchema, req.query);
  const { skip, take } = paginate(query.page, query.limit);
  const warehouseIds = reportWarehouses(req, query.warehouseId);

  const [rows, total] = await Promise.all([
    lowStockRows({ businessId: tenant.businessId, warehouseIds, skip, take }),
    lowStockCount({ businessId: tenant.businessId, warehouseIds }),
  ]);

  return sendData(
    res,
    rows.map((row) => ({
      stockLevelId: row.stock_level_id,
      warehouseId: row.warehouse_id,
      warehouseName: row.warehouse_name,
      productId: row.product_id,
      productName: row.product_name,
      variantId: row.variant_id,
      variantName: row.variant_name,
      quantity: qtyStr(row.quantity),
      threshold: qtyStr(row.threshold),
      status: Number(row.quantity) <= 0 ? "OUT_OF_STOCK" : "LOW_STOCK",
    })),
    200,
    paginationMeta(query.page, query.limit, total),
  );
}

export async function getExpiringBatches(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const query = parseReportQuery(reportExpiringBatchesQuerySchema, req.query);
  const { skip, take } = paginate(query.page, query.limit);
  const now = new Date();
  const horizon = new Date(now.getTime() + query.days * 24 * 60 * 60 * 1000);

  const where = {
    businessId: tenant.businessId,
    quantity: { gt: 0 },
    expiryDate: { not: null, lte: horizon },
    ...inWarehouses(reportWarehouses(req, query.warehouseId)),
  };

  const [batches, total] = await Promise.all([
    prisma.batch.findMany({
      where,
      include: {
        product: { select: { id: true, name: true, sku: true } },
        variant: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
      },
      orderBy: { expiryDate: "asc" },
      skip,
      take,
    }),
    prisma.batch.count({ where }),
  ]);

  return sendData(
    res,
    batches.map((batch) => ({
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      warehouseId: batch.warehouseId,
      warehouseName: batch.warehouse.name,
      productId: batch.productId,
      productName: batch.product.name,
      variantId: batch.variantId,
      variantName: batch.variant?.name ?? null,
      quantity: qtyStr(batch.quantity),
      expiryDate: batch.expiryDate?.toISOString() ?? null,
      isExpired: batch.expiryDate ? batch.expiryDate.getTime() < now.getTime() : false,
    })),
    200,
    paginationMeta(query.page, query.limit, total),
  );
}

export async function getSlowMovingStock(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const query = parseReportQuery(reportSlowMovingQuerySchema, req.query);
  const since = new Date(Date.now() - query.days * 24 * 60 * 60 * 1000);

  const stockLevels = await prisma.stockLevel.findMany({
    where: {
      businessId: tenant.businessId,
      quantity: { gt: 0 },
      ...inWarehouses(reportWarehouses(req, query.warehouseId)),
    },
    include: {
      product: { select: { id: true, name: true, sku: true } },
      variant: { select: { id: true, name: true } },
      warehouse: { select: { id: true, name: true } },
    },
    take: 5000,
  });

  const recentlySold = await prisma.stockMovement.groupBy({
    by: ["productId", "variantId"],
    where: {
      businessId: tenant.businessId,
      type: "SALE_OUT",
      createdAt: { gte: since },
    },
  });
  const activeKey = (productId: string, variantId: string | null) => `${productId}::${variantId ?? ""}`;
  const activeSet = new Set(recentlySold.map((row) => activeKey(row.productId, row.variantId)));

  const slowMoving = stockLevels.filter((sl) => !activeSet.has(activeKey(sl.productId, sl.variantId)));
  const total = slowMoving.length;
  const paged = slowMoving.slice((query.page - 1) * query.limit, (query.page - 1) * query.limit + query.limit);

  return sendData(
    res,
    paged.map((sl) => ({
      stockLevelId: sl.id,
      warehouseId: sl.warehouseId,
      warehouseName: sl.warehouse.name,
      productId: sl.productId,
      productName: sl.product.name,
      variantId: sl.variantId,
      variantName: sl.variant?.name ?? null,
      quantity: qtyStr(sl.quantity),
      daysWithoutSale: query.days,
    })),
    200,
    paginationMeta(query.page, query.limit, total),
  );
}
