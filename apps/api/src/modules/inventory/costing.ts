import { Prisma, type InventoryValuationMethod } from "@prisma/client";

/**
 * Cost layers: how much a stock line is worth, and what an issue costs.
 *
 * Every receipt opens a layer (quantity, unit cost). Every issue consumes
 * quantity from the open layers, oldest first, and the cost it takes out is
 * decided by the business's valuation method:
 *
 *   FIFO             each unit costs what its own layer cost.
 *   WEIGHTED_AVERAGE each unit costs the line's current average
 *                    (open value / open quantity). After the issue the open
 *                    layers are re-valued at the new average, so the line's
 *                    value always equals the sum of its open layers.
 *
 * Values are kept to 4 decimal places. The issue that empties a line takes
 * exactly what is left, so a line at zero quantity is always worth zero.
 *
 * Callers must hold the stock-line advisory lock (see stock.service.ts):
 * nothing here locks rows itself.
 */

const DP = 4;
const ZERO = new Prisma.Decimal(0);

export type StockLine = { businessId: string; warehouseId: string; productId: string; variantId: string | null };

function openLayers(tx: Prisma.TransactionClient, line: StockLine) {
  return tx.inventoryValuationLayer.findMany({
    where: { ...line, remainingQuantity: { gt: 0 } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

/** Average cost of what is on hand, or null when the line has no open layers. */
export async function currentAverageCost(tx: Prisma.TransactionClient, line: StockLine) {
  const layers = await openLayers(tx, line);
  const quantity = layers.reduce((sum, layer) => sum.plus(layer.remainingQuantity), ZERO);
  if (quantity.lte(0)) return null;
  const value = layers.reduce((sum, layer) => sum.plus(layer.remainingValue), ZERO);
  return value.dividedBy(quantity).toDecimalPlaces(DP);
}

export async function openLayer(
  tx: Prisma.TransactionClient,
  line: StockLine,
  args: { movementId: string | null; quantity: Prisma.Decimal; unitCost: Prisma.Decimal },
) {
  const unitCost = args.unitCost.toDecimalPlaces(DP);
  await tx.inventoryValuationLayer.create({
    data: {
      ...line,
      movementId: args.movementId,
      originalQuantity: args.quantity,
      remainingQuantity: args.quantity,
      unitCost,
      remainingValue: args.quantity.times(unitCost).toDecimalPlaces(DP),
    },
  });
}

/**
 * Takes `quantity` (positive) out of the line's layers and returns the total
 * cost taken. `fallbackUnitCost` prices any quantity the layers cannot cover;
 * with the ledger intact that never happens, because stock cannot go below
 * zero and every receipt opens a layer.
 */
export async function consumeLayers(
  tx: Prisma.TransactionClient,
  line: StockLine,
  args: { quantity: Prisma.Decimal; method: InventoryValuationMethod; fallbackUnitCost: Prisma.Decimal },
): Promise<Prisma.Decimal> {
  const layers = await openLayers(tx, line);
  const openQuantity = layers.reduce((sum, layer) => sum.plus(layer.remainingQuantity), ZERO);
  const openValue = layers.reduce((sum, layer) => sum.plus(layer.remainingValue), ZERO);

  const covered = Prisma.Decimal.min(args.quantity, openQuantity);
  const shortfall = args.quantity.minus(covered);
  let cost = ZERO;

  if (args.method === "FIFO" || covered.equals(openQuantity)) {
    // FIFO, or an issue that empties the line (same result under both methods).
    let need = covered;
    for (const layer of layers) {
      if (need.lte(0)) break;
      const take = Prisma.Decimal.min(need, layer.remainingQuantity);
      const remaining = layer.remainingQuantity.minus(take);
      const taken = remaining.isZero() ? layer.remainingValue : take.times(layer.unitCost).toDecimalPlaces(DP);
      cost = cost.plus(taken);
      need = need.minus(take);
      await tx.inventoryValuationLayer.update({
        where: { id: layer.id },
        data: { remainingQuantity: remaining, remainingValue: layer.remainingValue.minus(taken) },
      });
    }
  } else {
    // Weighted average: price at the average, consume quantity oldest-first,
    // then re-value what is left so the layers still sum to the line's value.
    cost = covered.times(openValue).dividedBy(openQuantity).toDecimalPlaces(DP);
    const valueLeft = openValue.minus(cost);
    const quantityLeft = openQuantity.minus(covered);
    const averageLeft = valueLeft.dividedBy(quantityLeft);

    let need = covered;
    const survivors: Array<{ id: string; remaining: Prisma.Decimal }> = [];
    for (const layer of layers) {
      const take = Prisma.Decimal.min(need, layer.remainingQuantity);
      need = need.minus(take);
      const remaining = layer.remainingQuantity.minus(take);
      if (remaining.isZero()) {
        await tx.inventoryValuationLayer.update({
          where: { id: layer.id },
          data: { remainingQuantity: ZERO, remainingValue: ZERO },
        });
      } else {
        survivors.push({ id: layer.id, remaining });
      }
    }
    let assigned = ZERO;
    for (const [index, layer] of survivors.entries()) {
      const value =
        index === survivors.length - 1
          ? valueLeft.minus(assigned)
          : layer.remaining.times(averageLeft).toDecimalPlaces(DP);
      assigned = assigned.plus(value);
      await tx.inventoryValuationLayer.update({
        where: { id: layer.id },
        data: { remainingQuantity: layer.remaining, remainingValue: value },
      });
    }
  }

  if (shortfall.gt(0)) {
    cost = cost.plus(shortfall.times(args.fallbackUnitCost).toDecimalPlaces(DP));
  }
  return cost;
}
