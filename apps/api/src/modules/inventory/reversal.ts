import { Prisma } from "@prisma/client";
import { badRequest, conflict } from "../../lib/errors.js";
import type { TrackingInput } from "./tracking.js";

/**
 * Tracking for a movement that reverses earlier ones: a customer return
 * reverses a sale, a supplier return reverses a receipt.
 *
 * Batches: stock goes back to (or comes out of) the batches the original
 * movements touched, less what earlier reversals already moved, latest first.
 * Serials: the caller names them, and each must be one the original
 * movements touched.
 */

const ZERO = new Prisma.Decimal(0);

async function batchTotals(tx: Prisma.TransactionClient, movementIds: string[]) {
  const totals = new Map<string, Prisma.Decimal>();
  if (movementIds.length === 0) return totals;
  const rows = await tx.inventoryMovementAllocation.findMany({
    where: { movementId: { in: movementIds }, batchId: { not: null } },
    orderBy: { createdAt: "asc" },
  });
  for (const row of rows) {
    totals.set(row.batchId!, (totals.get(row.batchId!) ?? ZERO).plus(row.quantity.abs()));
  }
  return totals;
}

export async function reversalTracking(
  tx: Prisma.TransactionClient,
  args: {
    trackingMethod: "NONE" | "BATCH" | "SERIAL";
    productName: string;
    originalMovementIds: string[];
    priorReversalMovementIds: string[];
    quantity: Prisma.Decimal;
    serials?: string[] | null;
  },
): Promise<TrackingInput | null> {
  if (args.trackingMethod === "NONE") {
    if (args.serials?.length) throw badRequest(`${args.productName} does not track serial numbers`);
    return null;
  }

  if (args.trackingMethod === "SERIAL") {
    const serials = (args.serials ?? []).map((serial) => serial.trim());
    const original = await tx.inventoryMovementAllocation.findMany({
      where: { movementId: { in: args.originalMovementIds }, serialNumberId: { not: null } },
      include: { serialNumber: { select: { serialNumber: true } } },
    });
    const allowed = new Set(original.map((row) => row.serialNumber!.serialNumber));
    for (const serial of serials) {
      if (!allowed.has(serial)) {
        throw conflict(`Serial ${serial} is not part of the original transaction`);
      }
    }
    return { serials };
  }

  const original = await batchTotals(tx, args.originalMovementIds);
  const reversed = await batchTotals(tx, args.priorReversalMovementIds);
  const batches: NonNullable<TrackingInput["batches"]> = [];
  let need = args.quantity;
  for (const batchId of [...original.keys()].reverse()) {
    if (need.lte(0)) break;
    const open = original.get(batchId)!.minus(reversed.get(batchId) ?? ZERO);
    if (open.lte(0)) continue;
    const take = Prisma.Decimal.min(open, need);
    batches.push({ batchId, quantity: take });
    need = need.minus(take);
  }
  if (need.gt(0)) {
    throw conflict(`Cannot work out which batches of ${args.productName} to use for this return`);
  }
  return { batches };
}
