import { Prisma, type SerialNumberStatus, type StockMovementType, type TrackingMethod } from "@prisma/client";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import type { StockLine } from "./costing.js";

/**
 * Batch and serial tracking for one stock movement.
 *
 * A movement of a batch-tracked product is split over batches; a movement of
 * a serial-tracked product names every unit. The split is written as
 * `inventory_movement_allocations` rows (signed like the movement), and the
 * batch quantity and serial status are projections of those rows.
 *
 * Invariants kept here, and checked by reconciliation:
 *   batch.quantity  = SUM(allocations of that batch)
 *   BATCH product:  stock balance = SUM(its batches in that warehouse)
 *   SERIAL product: stock balance = COUNT(its IN_STOCK serials in that warehouse)
 *
 * Callers hold the stock-line advisory lock, which covers every batch of the
 * line. Serials are unique per product, so a serial is read with a row lock.
 */

const ZERO = new Prisma.Decimal(0);

export type BatchRequest = {
  batchId?: string | null;
  batchNumber?: string | null;
  expiryDate?: Date | null;
  manufactureDate?: Date | null;
  quantity: Prisma.Decimal | string | number;
};

export type TrackingInput = {
  batches?: BatchRequest[] | null;
  serials?: string[] | null;
};

export type PlannedAllocation = {
  batchId: string | null;
  serialNumberId: string | null;
  serialNumber: string | null;
  quantity: Prisma.Decimal;
};

type ProductTracking = { id: string; name: string; trackingMethod: TrackingMethod; warrantyMonths: number | null };

/** Serial status after an issue of this type. */
const ISSUED_STATUS: Partial<Record<StockMovementType, SerialNumberStatus>> = {
  SALE_OUT: "SOLD",
  TRANSFER_OUT: "IN_TRANSIT",
  RETURN_OUT: "RETURNED",
  ADJUSTMENT_OUT: "WRITTEN_OFF",
};

/** Statuses a serial may be in to be received by a movement of this type. */
function receivableFrom(type: StockMovementType): SerialNumberStatus[] {
  switch (type) {
    case "TRANSFER_IN":
      return ["IN_TRANSIT"];
    case "RETURN_IN":
      return ["SOLD"];
    default:
      return ["SOLD", "RETURNED", "WRITTEN_OFF"];
  }
}

function startOfToday() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function sameDay(a: Date | null, b: Date | null) {
  if (!a || !b) return a === b;
  return a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);
}

/** Rejects tracking details the product does not use, and missing ones it needs. */
export function assertTrackingShape(product: ProductTracking, quantity: Prisma.Decimal, input?: TrackingInput | null) {
  const batches = input?.batches?.length ? input.batches : null;
  const serials = input?.serials?.length ? input.serials : null;
  if (product.trackingMethod !== "BATCH" && batches) {
    throw badRequest(`${product.name} does not track batches`);
  }
  if (product.trackingMethod !== "SERIAL" && serials) {
    throw badRequest(`${product.name} does not track serial numbers`);
  }
  if (product.trackingMethod === "SERIAL") {
    if (!quantity.isInteger()) {
      throw badRequest(`${product.name} is tracked by serial number, so its quantity must be a whole number`);
    }
    const names = (serials ?? []).map((serial) => serial.trim());
    if (names.length !== quantity.abs().toNumber()) {
      throw badRequest(`${product.name} needs ${quantity.abs().toFixed(0)} serial number(s), got ${names.length}`);
    }
    if (names.some((name) => !name) || new Set(names).size !== names.length) {
      throw badRequest(`Serial numbers for ${product.name} must be non-empty and different`);
    }
  }
}

export async function planBatchReceipt(
  tx: Prisma.TransactionClient,
  line: StockLine,
  product: ProductTracking,
  quantity: Prisma.Decimal,
  requests: BatchRequest[] | null | undefined,
): Promise<PlannedAllocation[]> {
  if (!requests?.length) {
    throw badRequest(`${product.name} is tracked by batch: say which batch the stock goes into`);
  }
  const total = requests.reduce((sum, request) => sum.plus(new Prisma.Decimal(request.quantity)), ZERO);
  if (!total.equals(quantity)) {
    throw badRequest(`Batch quantities for ${product.name} add up to ${total.toFixed(3)}, not ${quantity.toFixed(3)}`);
  }

  const plan: PlannedAllocation[] = [];
  for (const request of requests) {
    const batchQuantity = new Prisma.Decimal(request.quantity);
    if (batchQuantity.lte(0)) throw badRequest("Each batch quantity must be positive");
    let batch = await findLineBatch(tx, line, request);
    if (batch) {
      if (
        request.expiryDate !== undefined &&
        request.expiryDate !== null &&
        !sameDay(batch.expiryDate, request.expiryDate)
      ) {
        throw conflict(`Batch ${batch.batchNumber} already exists with a different expiry date`);
      }
    } else {
      if (request.batchId) throw notFound("Batch not found");
      const batchNumber = request.batchNumber?.trim();
      if (!batchNumber) throw badRequest(`A batch number is required for ${product.name}`);
      batch = await tx.batch.create({
        data: {
          ...line,
          batchNumber,
          expiryDate: request.expiryDate ?? null,
          manufactureDate: request.manufactureDate ?? null,
          quantity: ZERO,
        },
      });
    }
    plan.push({ batchId: batch.id, serialNumberId: null, serialNumber: null, quantity: batchQuantity });
  }
  return plan;
}

/**
 * Picks the batches an issue comes out of. Named batches are used as given;
 * otherwise first-expiry-first-out, then oldest batch. Sales never take
 * expired batches; adjustments and returns to the supplier may.
 */
export async function planBatchIssue(
  tx: Prisma.TransactionClient,
  line: StockLine,
  product: ProductTracking,
  quantity: Prisma.Decimal,
  type: StockMovementType,
  requests: BatchRequest[] | null | undefined,
): Promise<PlannedAllocation[]> {
  const blockExpired = type === "SALE_OUT";
  const today = startOfToday();
  const plan: PlannedAllocation[] = [];

  if (requests?.length) {
    const total = requests.reduce((sum, request) => sum.plus(new Prisma.Decimal(request.quantity)), ZERO);
    if (!total.equals(quantity)) {
      throw badRequest(
        `Batch quantities for ${product.name} add up to ${total.toFixed(3)}, not ${quantity.toFixed(3)}`,
      );
    }
    for (const request of requests) {
      const take = new Prisma.Decimal(request.quantity);
      const batch = await findLineBatch(tx, line, request);
      if (!batch) throw notFound(`Batch ${request.batchNumber ?? request.batchId} not found in this warehouse`);
      if (blockExpired && batch.expiryDate && batch.expiryDate < today) {
        throw conflict(`Batch ${batch.batchNumber} has expired and cannot be sold`);
      }
      if (batch.quantity.lt(take)) {
        throw conflict(`Batch ${batch.batchNumber} holds ${batch.quantity.toFixed(3)}, less than ${take.toFixed(3)}`);
      }
      plan.push({ batchId: batch.id, serialNumberId: null, serialNumber: null, quantity: take.negated() });
    }
    return plan;
  }

  const batches = await tx.batch.findMany({
    where: {
      ...line,
      quantity: { gt: 0 },
      ...(blockExpired ? { OR: [{ expiryDate: null }, { expiryDate: { gte: today } }] } : {}),
    },
    orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }, { id: "asc" }],
  });
  let need = quantity;
  for (const batch of batches) {
    if (need.lte(0)) break;
    const take = Prisma.Decimal.min(need, batch.quantity);
    plan.push({ batchId: batch.id, serialNumberId: null, serialNumber: null, quantity: take.negated() });
    need = need.minus(take);
  }
  if (need.gt(0)) {
    throw conflict(
      blockExpired
        ? `Not enough unexpired stock of ${product.name} in this warehouse`
        : `Not enough stock of ${product.name} in its batches`,
    );
  }
  return plan;
}

export async function planSerials(
  tx: Prisma.TransactionClient,
  line: StockLine,
  product: ProductTracking,
  direction: "in" | "out",
  type: StockMovementType,
  serials: string[],
): Promise<PlannedAllocation[]> {
  const plan: PlannedAllocation[] = [];
  for (const raw of serials) {
    const serialNumber = raw.trim();
    const rows = await tx.$queryRaw<
      Array<{ id: string; status: SerialNumberStatus; warehouse_id: string | null; variant_id: string | null }>
    >`SELECT "id", "status", "warehouse_id", "variant_id" FROM "inventory_serial_numbers"
      WHERE "tenant_id" = ${line.businessId}::uuid AND "product_id" = ${line.productId}::uuid
        AND "serial_number" = ${serialNumber}
      FOR NO KEY UPDATE`;
    const existing = rows[0];

    if (direction === "out") {
      if (!existing || existing.status !== "IN_STOCK" || existing.warehouse_id !== line.warehouseId) {
        throw conflict(`Serial ${serialNumber} of ${product.name} is not in stock in this warehouse`);
      }
      if ((existing.variant_id ?? null) !== line.variantId) {
        throw conflict(`Serial ${serialNumber} belongs to a different variant`);
      }
      plan.push({ batchId: null, serialNumberId: existing.id, serialNumber, quantity: new Prisma.Decimal(-1) });
      continue;
    }

    if (existing) {
      if (!receivableFrom(type).includes(existing.status)) {
        throw conflict(`Serial ${serialNumber} of ${product.name} cannot be received: it is ${existing.status}`);
      }
      if ((existing.variant_id ?? null) !== line.variantId) {
        throw conflict(`Serial ${serialNumber} belongs to a different variant`);
      }
      plan.push({ batchId: null, serialNumberId: existing.id, serialNumber, quantity: new Prisma.Decimal(1) });
    } else {
      if (type === "TRANSFER_IN" || type === "RETURN_IN") {
        throw conflict(`Serial ${serialNumber} of ${product.name} was never issued`);
      }
      plan.push({ batchId: null, serialNumberId: null, serialNumber, quantity: new Prisma.Decimal(1) });
    }
  }
  return plan;
}

/** Writes the allocation rows and the batch / serial projections, once the movement exists. */
export async function applyAllocations(
  tx: Prisma.TransactionClient,
  line: StockLine,
  product: ProductTracking,
  args: { movementId: string; type: StockMovementType; plan: PlannedAllocation[] },
) {
  const now = new Date();
  for (const item of args.plan) {
    let serialNumberId = item.serialNumberId;

    if (item.batchId) {
      const updated = await tx.batch.update({
        where: { id: item.batchId },
        data: { quantity: { increment: item.quantity } },
        select: { quantity: true, batchNumber: true },
      });
      if (updated.quantity.isNegative()) {
        throw conflict(`Batch ${updated.batchNumber} would go below zero`);
      }
    }

    if (item.serialNumber !== null) {
      if (item.quantity.isPositive()) {
        const data = {
          status: "IN_STOCK" as const,
          warehouseId: line.warehouseId,
          lastMovementId: args.movementId,
        };
        if (serialNumberId) {
          await tx.serialNumber.update({ where: { id: serialNumberId }, data });
        } else {
          const created = await tx.serialNumber.create({
            data: {
              ...data,
              businessId: line.businessId,
              productId: line.productId,
              variantId: line.variantId,
              serialNumber: item.serialNumber,
              receivedAt: now,
            },
            select: { id: true },
          });
          serialNumberId = created.id;
        }
      } else {
        const status = ISSUED_STATUS[args.type] ?? "WRITTEN_OFF";
        await tx.serialNumber.update({
          where: { id: serialNumberId! },
          data: {
            status,
            lastMovementId: args.movementId,
            ...(status === "SOLD"
              ? {
                  soldAt: now,
                  warrantyExpiresAt: product.warrantyMonths
                    ? new Date(
                        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + product.warrantyMonths, now.getUTCDate()),
                      )
                    : null,
                }
              : {}),
          },
        });
      }
    }

    await tx.inventoryMovementAllocation.create({
      data: {
        businessId: line.businessId,
        movementId: args.movementId,
        batchId: item.batchId,
        serialNumberId,
        quantity: item.quantity,
      },
    });
  }
}

async function findLineBatch(tx: Prisma.TransactionClient, line: StockLine, request: BatchRequest) {
  if (request.batchId) {
    return tx.batch.findFirst({ where: { ...line, id: request.batchId } });
  }
  const batchNumber = request.batchNumber?.trim();
  if (!batchNumber) return null;
  return tx.batch.findFirst({ where: { ...line, batchNumber } });
}

/**
 * The batches and serials a movement touched, in a form another movement can
 * replay (a transfer receipt mirrors its dispatch, a return mirrors its sale).
 */
export async function movementTracking(tx: Prisma.TransactionClient, movementId: string) {
  const allocations = await tx.inventoryMovementAllocation.findMany({
    where: { movementId },
    include: { batch: true, serialNumber: { select: { serialNumber: true } } },
    orderBy: { createdAt: "asc" },
  });
  return allocations.map((allocation) => ({
    quantity: allocation.quantity.abs(),
    batch: allocation.batch
      ? {
          id: allocation.batch.id,
          batchNumber: allocation.batch.batchNumber,
          expiryDate: allocation.batch.expiryDate,
          manufactureDate: allocation.batch.manufactureDate,
        }
      : null,
    serialNumber: allocation.serialNumber?.serialNumber ?? null,
  }));
}
