import type { createStockCountSchema, updateStockCountItemsSchema } from "@daljir/validation";
import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { writeAudit } from "../../../lib/audit.js";
import { badRequest, conflict } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { applyStockMovement, lockStockLines } from "../../inventory/stock.service.js";
import { countDelta, MAX_COUNT_LINES, nextCountNumber, serialDifference } from "../domain/control-policy.js";
import * as repo from "../infrastructure/control-repository.js";

export type Actor = { businessId: string; userId: string; ipAddress?: string | null };

const ZERO = new Prisma.Decimal(0);

/**
 * Opens a count: one line per stock line in the warehouse (per batch for
 * batch-tracked products), with the system quantity at that moment.
 */
export function createCount(actor: Actor, input: z.infer<typeof createStockCountSchema>) {
  return prisma.$transaction(async (tx) => {
    const warehouse = await repo.findWarehouseOr404(tx, actor.businessId, input.warehouseId);

    const products = await tx.product.findMany({
      where: {
        businessId: actor.businessId,
        status: "ACTIVE",
        trackStock: true,
        isBundle: false,
        ...(input.productIds ? { id: { in: input.productIds } } : {}),
        ...(input.categoryId ? { categoryId: input.categoryId } : {}),
      },
      select: { id: true, trackingMethod: true, hasVariants: true },
    });
    if (input.productIds && products.length !== new Set(input.productIds).size) {
      throw badRequest("Some products were not found, are archived, or do not track stock");
    }
    const productById = new Map(products.map((product) => [product.id, product]));

    const levels = await tx.stockLevel.findMany({
      where: { businessId: actor.businessId, warehouseId: warehouse.id, productId: { in: products.map((p) => p.id) } },
    });
    const batches = await tx.batch.findMany({
      where: {
        businessId: actor.businessId,
        warehouseId: warehouse.id,
        productId: { in: products.filter((p) => p.trackingMethod === "BATCH").map((p) => p.id) },
        quantity: { gt: 0 },
      },
      orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { batchNumber: "asc" }],
    });

    type Line = { productId: string; variantId: string | null; batchId: string | null; expected: Prisma.Decimal };
    const lines: Line[] = [];
    for (const level of levels) {
      if (productById.get(level.productId)?.trackingMethod === "BATCH") continue;
      lines.push({ productId: level.productId, variantId: level.variantId, batchId: null, expected: level.quantity });
    }
    for (const batch of batches) {
      lines.push({
        productId: batch.productId,
        variantId: batch.variantId,
        batchId: batch.id,
        expected: batch.quantity,
      });
    }
    // Named products that have never had stock here still get a line, so
    // stock found on the shelf can be recorded.
    if (input.productIds) {
      for (const product of products) {
        if (
          !product.hasVariants &&
          product.trackingMethod !== "BATCH" &&
          !lines.some((l) => l.productId === product.id)
        ) {
          lines.push({ productId: product.id, variantId: null, batchId: null, expected: ZERO });
        }
      }
    }
    if (lines.length === 0) throw badRequest("There is nothing to count in this warehouse for that selection");
    if (lines.length > MAX_COUNT_LINES) {
      throw badRequest(`A count can hold at most ${MAX_COUNT_LINES} lines; count by category instead`);
    }

    const countNumber = nextCountNumber(await repo.countNumberLock(tx, actor.businessId));
    const count = await tx.stockCount.create({
      data: {
        businessId: actor.businessId,
        warehouseId: warehouse.id,
        countNumber,
        notes: input.notes ?? null,
        createdById: actor.userId,
        items: {
          create: lines.map((line) => ({
            businessId: actor.businessId,
            productId: line.productId,
            variantId: line.variantId,
            batchId: line.batchId,
            expectedQuantity: line.expected,
          })),
        },
      },
    });
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "stock-count.create",
        entityType: "StockCount",
        entityId: count.id,
        metadata: { countNumber, lines: lines.length },
        ipAddress: actor.ipAddress,
      },
      tx,
    );
    return repo.findCountOr404(tx, actor.businessId, count.id);
  });
}

export function recordCounts(actor: Actor, countId: string, input: z.infer<typeof updateStockCountItemsSchema>) {
  return prisma.$transaction(async (tx) => {
    await repo.lockCount(tx, countId);
    const count = await repo.findCountOr404(tx, actor.businessId, countId);
    if (count.status !== "DRAFT") throw conflict(`This count is ${count.status} and can no longer change`);
    const itemById = new Map(count.items.map((item) => [item.id, item]));

    for (const change of input.items) {
      const item = itemById.get(change.id);
      if (!item) throw badRequest(`Line ${change.id} is not part of this count`);
      const isSerial = item.product.trackingMethod === "SERIAL";
      if (!isSerial && change.countedSerials) {
        throw badRequest(`${item.product.name} is not tracked by serial number`);
      }
      let countedQuantity: Prisma.Decimal | null | undefined;
      let countedSerials: string[] | undefined;
      if (isSerial && change.countedSerials) {
        countedSerials = [...new Set(change.countedSerials.map((serial) => serial.trim()))];
        countedQuantity = new Prisma.Decimal(countedSerials.length);
      } else if (isSerial && change.countedQuantity !== undefined) {
        throw badRequest(`${item.product.name} is counted by scanning its serial numbers`);
      } else if (change.countedQuantity !== undefined) {
        countedQuantity = change.countedQuantity === null ? null : new Prisma.Decimal(change.countedQuantity);
      }
      await tx.stockCountItem.update({
        where: { id: item.id },
        data: { countedQuantity, countedSerials, notes: change.notes },
      });
    }
    return repo.findCountOr404(tx, actor.businessId, count.id);
  });
}

/**
 * Posts a count: every difference becomes a line of one RECOUNT stock
 * adjustment, through the ledger like any other adjustment.
 */
export function postCount(actor: Actor, countId: string) {
  return prisma.$transaction(async (tx) => {
    await repo.lockCount(tx, countId);
    const count = await repo.findCountOr404(tx, actor.businessId, countId);
    if (count.status !== "DRAFT") throw conflict(`This count is already ${count.status}`);
    const uncounted = count.items.filter((item) => item.countedQuantity === null);
    if (uncounted.length) {
      throw conflict(`${uncounted.length} line(s) have not been counted yet`);
    }

    await lockStockLines(
      tx,
      count.items.map((item) => ({
        businessId: actor.businessId,
        warehouseId: count.warehouseId,
        productId: item.productId,
        variantId: item.variantId,
      })),
    );

    const adjustment = await tx.stockAdjustment.create({
      data: {
        businessId: actor.businessId,
        warehouseId: count.warehouseId,
        reason: "RECOUNT",
        reference: count.countNumber,
        notes: `Stock count ${count.countNumber}`,
        status: "APPLIED",
        createdById: actor.userId,
      },
    });

    let changedLines = 0;
    for (const item of count.items) {
      const line = {
        businessId: actor.businessId,
        warehouseId: count.warehouseId,
        productId: item.productId,
        variantId: item.variantId,
      };
      const counted = item.countedQuantity!;
      let system: Prisma.Decimal;
      const movements: Array<{
        quantity: Prisma.Decimal;
        tracking: { batches?: Array<{ batchId: string; quantity: Prisma.Decimal }>; serials?: string[] } | null;
      }> = [];

      if (item.product.trackingMethod === "SERIAL") {
        const expected = (await repo.inStockSerials(tx, line)).map((row) => row.serialNumber);
        system = new Prisma.Decimal(expected.length);
        const { missing, extra } = serialDifference(expected, item.countedSerials);
        if (missing.length)
          movements.push({ quantity: new Prisma.Decimal(-missing.length), tracking: { serials: missing } });
        if (extra.length) movements.push({ quantity: new Prisma.Decimal(extra.length), tracking: { serials: extra } });
      } else if (item.batchId) {
        const batch = await tx.batch.findUniqueOrThrow({ where: { id: item.batchId } });
        system = batch.quantity;
        const delta = countDelta(counted, system);
        if (!delta.isZero()) {
          movements.push({ quantity: delta, tracking: { batches: [{ batchId: batch.id, quantity: delta.abs() }] } });
        }
      } else {
        const level = await tx.stockLevel.findFirst({ where: line });
        system = level?.quantity ?? ZERO;
        const delta = countDelta(counted, system);
        if (!delta.isZero()) movements.push({ quantity: delta, tracking: null });
      }

      for (const movement of movements) {
        const applied = await applyStockMovement(tx, {
          ...line,
          type: movement.quantity.isPositive() ? "ADJUSTMENT_IN" : "ADJUSTMENT_OUT",
          quantity: movement.quantity,
          tracking: movement.tracking,
          referenceType: "StockAdjustment",
          referenceId: adjustment.id,
          notes: `Stock count ${count.countNumber}`,
          createdById: actor.userId,
        });
        await tx.stockAdjustmentItem.create({
          data: {
            businessId: actor.businessId,
            adjustmentId: adjustment.id,
            productId: item.productId,
            variantId: item.variantId,
            quantityDelta: movement.quantity,
            unitCost: applied.unitCost.toDecimalPlaces(2),
            movementId: applied.id,
          },
        });
      }
      if (movements.length) changedLines += 1;
      await tx.stockCountItem.update({ where: { id: item.id }, data: { postedSystemQuantity: system } });
    }

    await tx.stockCount.update({
      where: { id: count.id },
      data: { status: "POSTED", postedAt: new Date(), postedById: actor.userId, adjustmentId: adjustment.id },
    });
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "stock-count.post",
        entityType: "StockCount",
        entityId: count.id,
        metadata: { countNumber: count.countNumber, changedLines, adjustmentId: adjustment.id },
        ipAddress: actor.ipAddress,
      },
      tx,
    );
    return repo.findCountOr404(tx, actor.businessId, count.id);
  });
}

export function cancelCount(actor: Actor, countId: string) {
  return prisma.$transaction(async (tx) => {
    await repo.lockCount(tx, countId);
    const count = await repo.findCountOr404(tx, actor.businessId, countId);
    if (count.status !== "DRAFT") throw conflict(`This count is already ${count.status}`);
    await tx.stockCount.update({ where: { id: count.id }, data: { status: "CANCELLED" } });
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "stock-count.cancel",
        entityType: "StockCount",
        entityId: count.id,
        ipAddress: actor.ipAddress,
      },
      tx,
    );
    return repo.findCountOr404(tx, actor.businessId, count.id);
  });
}
