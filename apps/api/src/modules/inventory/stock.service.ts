import { stockLineLockKey } from "@daljir/database";
import { Prisma, type StockMovementType } from "@prisma/client";
import { AppError, badRequest, conflict, notFound } from "../../lib/errors.js";
import { consumeLayers, currentAverageCost, openLayer, type StockLine } from "./costing.js";
import {
  applyAllocations,
  assertTrackingShape,
  planBatchIssue,
  planBatchReceipt,
  planSerials,
  type PlannedAllocation,
  type TrackingInput,
} from "./tracking.js";

export type { TrackingInput } from "./tracking.js";

export type StockMovementInput = {
  businessId: string;
  warehouseId: string;
  productId: string;
  variantId?: string | null;
  type: StockMovementType;
  quantity: Prisma.Decimal | string;
  /**
   * Receipts: cost per unit coming in. When omitted, the line's current
   * average (or the product's reference cost) is used. Issues: ignored; the
   * valuation method decides what an issue costs.
   */
  unitCost?: Prisma.Decimal | string | null;
  /** Batches or serial numbers, for products that track them. */
  tracking?: TrackingInput | null;
  referenceType: string;
  referenceId: string;
  notes?: string | null;
  createdById: string;
};

export type AppliedMovement = {
  id: string;
  /** Cost per unit, 4 dp. For an issue, what left the stock value. */
  unitCost: Prisma.Decimal;
  /** quantity x cost, 4 dp, always positive. */
  totalCost: Prisma.Decimal;
  allocations: PlannedAllocation[];
};

function toDecimal(value: Prisma.Decimal | string | number): Prisma.Decimal {
  return value instanceof Prisma.Decimal ? value : new Prisma.Decimal(value);
}

/**
 * The only way stock changes.
 *
 * SIGN CONVENTION: `quantity` is signed. Positive receives stock
 * (PURCHASE_IN, ADJUSTMENT_IN, TRANSFER_IN, RETURN_IN, OPENING_BALANCE),
 * negative issues it (SALE_OUT, ADJUSTMENT_OUT, TRANSFER_OUT, RETURN_OUT).
 * The movement row stores the same signed value, so per stock line
 * SUM(movements.quantity) = stock_balances.quantity. That is the ledger
 * invariant reconciliation checks.
 *
 * In one call, under one lock, this writes:
 *   - the movement (with the cost the valuation method assigns),
 *   - the stock balance,
 *   - the cost layer (receipt) or the layer consumption (issue),
 *   - batch / serial allocations for products that track them.
 *
 * CONCURRENCY: a transaction-scoped advisory lock on
 * (business, warehouse, product, variant) serialises every movement on the
 * same line, which also covers its batches and cost layers. Operations that
 * touch several lines call `lockStockLines` first, in sorted order.
 */
export async function applyStockMovement(
  tx: Prisma.TransactionClient,
  input: StockMovementInput,
): Promise<AppliedMovement> {
  const quantity = toDecimal(input.quantity);
  if (quantity.isZero()) {
    throw badRequest("A stock movement needs a quantity other than zero");
  }
  const line: StockLine = {
    businessId: input.businessId,
    warehouseId: input.warehouseId,
    productId: input.productId,
    variantId: input.variantId ?? null,
  };

  await lockStockLine(tx, line);

  const product = await tx.product.findFirst({
    where: { id: line.productId, businessId: line.businessId },
    select: { id: true, name: true, trackingMethod: true, warrantyMonths: true, costPrice: true, isBundle: true },
  });
  if (!product) throw notFound("Product not found");
  if (product.isBundle) throw conflict(`${product.name} is a bundle and holds no stock of its own`);
  const variant = line.variantId
    ? await tx.productVariant.findFirst({
        where: { id: line.variantId, productId: line.productId, businessId: line.businessId },
        select: { costPrice: true },
      })
    : null;
  if (line.variantId && !variant) throw notFound("Product variant not found");
  const referenceCost = variant?.costPrice ?? product.costPrice;

  const existing = await tx.stockLevel.findFirst({ where: line });
  const nextQuantity = (existing?.quantity ?? new Prisma.Decimal(0)).add(quantity);
  if (nextQuantity.isNegative()) {
    throw conflict("This movement would drive stock below zero");
  }

  // ---- tracking plan (validated before anything is written) ----
  assertTrackingShape(product, quantity, input.tracking);
  let plan: PlannedAllocation[] = [];
  if (product.trackingMethod === "BATCH") {
    plan = quantity.isPositive()
      ? await planBatchReceipt(tx, line, product, quantity, input.tracking?.batches)
      : await planBatchIssue(tx, line, product, quantity.abs(), input.type, input.tracking?.batches);
  } else if (product.trackingMethod === "SERIAL") {
    plan = await planSerials(
      tx,
      line,
      product,
      quantity.isPositive() ? "in" : "out",
      input.type,
      input.tracking!.serials!,
    );
  }

  // ---- cost ----
  let unitCost: Prisma.Decimal;
  let totalCost: Prisma.Decimal;
  if (quantity.isPositive()) {
    unitCost = (
      input.unitCost != null ? toDecimal(input.unitCost) : ((await currentAverageCost(tx, line)) ?? referenceCost)
    ).toDecimalPlaces(4);
    totalCost = quantity.times(unitCost).toDecimalPlaces(4);
  } else {
    const settings = await tx.businessSettings.findUnique({
      where: { businessId: line.businessId },
      select: { inventoryValuationMethod: true },
    });
    totalCost = await consumeLayers(tx, line, {
      quantity: quantity.abs(),
      method: settings?.inventoryValuationMethod ?? "WEIGHTED_AVERAGE",
      fallbackUnitCost: referenceCost,
    });
    unitCost = totalCost.dividedBy(quantity.abs()).toDecimalPlaces(4);
  }

  const batchIds = [...new Set(plan.map((item) => item.batchId).filter(Boolean))];
  const movement = await tx.stockMovement.create({
    data: {
      ...line,
      batchId: batchIds.length === 1 ? batchIds[0] : null,
      type: input.type,
      quantity,
      unitCost,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      notes: input.notes ?? null,
      performedById: input.createdById,
    },
    select: { id: true },
  });

  if (quantity.isPositive()) {
    await openLayer(tx, line, { movementId: movement.id, quantity, unitCost });
  }
  if (plan.length) {
    await applyAllocations(tx, line, product, { movementId: movement.id, type: input.type, plan });
  }

  if (existing) {
    await tx.stockLevel.update({ where: { id: existing.id }, data: { quantity: nextQuantity } });
  } else {
    await tx.stockLevel.create({ data: { ...line, quantity: nextQuantity } });
  }

  return { id: movement.id, unitCost, totalCost, allocations: plan };
}

/**
 * Preflight check used before building an outbound movement (sale, transfer
 * dispatch, negative adjustment, etc). `quantity` is the POSITIVE amount the
 * caller intends to remove from the warehouse. Available stock is computed
 * as `StockLevel.quantity - StockLevel.reservedQuantity`. Throws a 409
 * domain error when the requested quantity is not available.
 *
 * This is a convenience/fail-fast check — the authoritative guarantee
 * against negative stock is still enforced by `applyStockMovement` itself
 * (under the same advisory lock) at the moment the movement is written.
 */
export async function assertSufficientStock(
  tx: Prisma.TransactionClient,
  args: {
    businessId: string;
    warehouseId: string;
    productId: string;
    variantId?: string | null;
    quantity: Prisma.Decimal | string;
  },
): Promise<void> {
  const required = toDecimal(args.quantity);
  if (required.lte(0)) {
    return;
  }

  const variantId = args.variantId ?? null;
  const level = await tx.stockLevel.findFirst({
    where: {
      businessId: args.businessId,
      warehouseId: args.warehouseId,
      productId: args.productId,
      variantId,
    },
  });

  const available = (level?.quantity ?? new Prisma.Decimal(0)).minus(level?.reservedQuantity ?? new Prisma.Decimal(0));

  if (available.lt(required)) {
    throw new AppError(409, "INSUFFICIENT_STOCK", "Insufficient stock available for this operation", {
      productId: args.productId,
      variantId,
      available: available.toFixed(3),
      required: required.toFixed(3),
    });
  }
}

type StockLineKey = { businessId: string; warehouseId: string; productId: string; variantId?: string | null };

/**
 * Locks every stock line an operation will touch, in one global order,
 * before the first movement. Without this, a sale of [A, B] and an
 * adjustment of [B, A] each hold one line while waiting for the other and
 * Postgres aborts one of them with "deadlock detected".
 *
 * Call it at the start of any operation that moves more than one line.
 */
export async function lockStockLines(tx: Prisma.TransactionClient, lines: StockLineKey[]) {
  const unique = new Map(lines.map((line) => [stockLockKey(line), line]));
  for (const key of [...unique.keys()].sort()) {
    const line = unique.get(key)!;
    await lockStockLine(tx, { ...line, variantId: line.variantId ?? null });
  }
}

/** 404s unless every line's product, and its variant OF THAT PRODUCT, belongs to the business. */
export async function assertStockItemsInBusiness(
  tx: Prisma.TransactionClient,
  businessId: string,
  items: Array<{ productId: string; variantId?: string | null }>,
) {
  const products = await tx.product.findMany({
    where: { businessId, id: { in: [...new Set(items.map((item) => item.productId))] } },
    select: { id: true },
  });
  const productIds = new Set(products.map((product) => product.id));
  const variantIds = [...new Set(items.map((item) => item.variantId).filter((id): id is string => Boolean(id)))];
  const variants = variantIds.length
    ? await tx.productVariant.findMany({
        where: { businessId, id: { in: variantIds } },
        select: { id: true, productId: true },
      })
    : [];
  const productByVariant = new Map(variants.map((variant) => [variant.id, variant.productId]));
  for (const item of items) {
    if (!productIds.has(item.productId)) {
      throw notFound(`Product ${item.productId} not found`);
    }
    if (item.variantId && productByVariant.get(item.variantId) !== item.productId) {
      throw notFound(`Variant ${item.variantId} not found`);
    }
  }
}

/** Shared with the worker (reservation expiry), so both take the same lock. */
const stockLockKey = (key: StockLineKey) => stockLineLockKey(key);

async function lockStockLine(
  tx: Prisma.TransactionClient,
  key: { businessId: string; warehouseId: string; productId: string; variantId: string | null },
) {
  const lockKey = stockLockKey(key);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
}
