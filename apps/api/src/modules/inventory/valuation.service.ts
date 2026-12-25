import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";

/**
 * Single source of truth for stock valuation math, shared by
 * `GET /inventory/stock-levels/valuation` (this module) and
 * `GET /reports/inventory/valuation` (`reports/inventory.service.ts`,
 * which imports this function rather than re-implementing the
 * aggregation), mirroring how sales/purchases import
 * `inventory/stock.service.ts`.
 *
 * Valuation of a stock line = the remaining value of its open cost layers
 * (see costing.ts), i.e. what the stock cost under the business's
 * valuation method (FIFO or weighted average), not today's price list.
 * Zero-quantity lines are included in the aggregation (they simply
 * contribute `0` to the total) rather than filtered out, so a valuation
 * total always reflects every `StockLevel` row that exists for the
 * business/warehouse.
 *
 * Every accumulation below is full-precision `Prisma.Decimal` — nothing
 * is rounded to 2 decimal places until the caller formats the final
 * response (`.toFixed(2)`). Rounding intermediate per-line or
 * per-warehouse values before summing them would allow the grand total to
 * disagree with the sum of the true (unrounded) per-line values; rounding
 * only at the response boundary guarantees the total and the
 * per-warehouse breakdown are always mutually consistent.
 */
export type WarehouseValuation = {
  warehouseId: string;
  warehouseName: string;
  quantity: Prisma.Decimal;
  valuation: Prisma.Decimal;
};

export type StockValuationResult = {
  totalValue: Prisma.Decimal;
  totalQuantity: Prisma.Decimal;
  byWarehouse: WarehouseValuation[];
};

export async function computeStockValuation(params: {
  businessId: string;
  warehouseId?: string;
  /** Limits the valuation to these warehouses (an employee's assignments). */
  warehouseIds?: string[];
}): Promise<StockValuationResult> {
  const { businessId, warehouseId, warehouseIds } = params;
  const scope = {
    businessId,
    ...(warehouseId ? { warehouseId } : warehouseIds ? { warehouseId: { in: warehouseIds } } : {}),
  };

  const [levels, layers] = await Promise.all([
    prisma.stockLevel.findMany({
      where: scope,
      include: {
        product: { select: { costPrice: true } },
        variant: { select: { costPrice: true } },
        warehouse: { select: { id: true, name: true } },
      },
    }),
    prisma.inventoryValuationLayer.groupBy({
      by: ["warehouseId", "productId", "variantId"],
      where: { ...scope, remainingQuantity: { gt: 0 } },
      _sum: { remainingQuantity: true, remainingValue: true },
    }),
  ]);
  const layerByLine = new Map(
    layers.map((row) => [`${row.warehouseId}:${row.productId}:${row.variantId ?? ""}`, row._sum]),
  );

  const perWarehouse = new Map<string, WarehouseValuation>();
  let totalValue = new Prisma.Decimal(0);
  let totalQuantity = new Prisma.Decimal(0);

  for (const level of levels) {
    // Value = what the open cost layers hold. Quantity the layers do not
    // cover (only possible if the ledger was bypassed; reconciliation reports
    // it) is valued at the reference cost so it is not silently worth zero.
    const layer = layerByLine.get(`${level.warehouseId}:${level.productId}:${level.variantId ?? ""}`);
    const layerQuantity = layer?.remainingQuantity ?? new Prisma.Decimal(0);
    const uncovered = Prisma.Decimal.max(level.quantity.minus(layerQuantity), 0);
    const referenceCost = level.variant?.costPrice ?? level.product.costPrice;
    const lineValue = (layer?.remainingValue ?? new Prisma.Decimal(0)).add(uncovered.mul(referenceCost));

    totalValue = totalValue.add(lineValue);
    totalQuantity = totalQuantity.add(level.quantity);

    const existing = perWarehouse.get(level.warehouseId);
    if (existing) {
      existing.quantity = existing.quantity.add(level.quantity);
      existing.valuation = existing.valuation.add(lineValue);
    } else {
      perWarehouse.set(level.warehouseId, {
        warehouseId: level.warehouseId,
        warehouseName: level.warehouse.name,
        quantity: level.quantity,
        valuation: lineValue,
      });
    }
  }

  const byWarehouse = Array.from(perWarehouse.values()).sort((a, b) => a.warehouseName.localeCompare(b.warehouseName));

  return { totalValue, totalQuantity, byWarehouse };
}
