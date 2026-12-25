import { runInventoryReconciliation } from "@daljir/database";
import type {
  createReservationSchema,
  createWarehouseLocationSchema,
  updateWarehouseLocationSchema,
} from "@daljir/validation";
import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { writeAudit } from "../../../lib/audit.js";
import { badRequest, conflict, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { lockStockLines } from "../../inventory/stock.service.js";
import { availableStock } from "../domain/control-policy.js";
import * as repo from "../infrastructure/control-repository.js";
import type { Actor } from "./stock-count-service.js";

// ---------------------------------------------------------- reservations

/**
 * Holds stock for an order. Reserved stock stays on the shelf (physical) but
 * is no longer available to sell; `stock_balances.reserved_quantity` is the
 * sum of ACTIVE reservations, which reconciliation checks.
 */
export function createReservation(actor: Actor, input: z.infer<typeof createReservationSchema>) {
  return prisma.$transaction((tx) => reserveStock(tx, actor, input));
}

/**
 * Same as createReservation, inside the caller's transaction (Phase 4 sales
 * orders reserve every line of an order at once). Takes stock-line locks.
 */
export async function reserveStock(
  tx: Prisma.TransactionClient,
  actor: Actor,
  input: z.infer<typeof createReservationSchema>,
) {
  await repo.findWarehouseOr404(tx, actor.businessId, input.warehouseId);
  const product = await tx.product.findFirst({
    where: { id: input.productId, businessId: actor.businessId },
    select: { id: true, name: true, trackStock: true, isBundle: true, status: true },
  });
  if (!product) throw notFound("Product not found");
  if (!product.trackStock || product.isBundle) throw conflict(`${product.name} holds no stock to reserve`);
  if (input.variantId) {
    const variant = await tx.productVariant.findFirst({
      where: { id: input.variantId, productId: product.id, businessId: actor.businessId },
    });
    if (!variant) throw notFound("Variant not found");
  }
  const line = {
    businessId: actor.businessId,
    warehouseId: input.warehouseId,
    productId: product.id,
    variantId: input.variantId ?? null,
  };
  await lockStockLines(tx, [line]);
  const level = await tx.stockLevel.findFirst({ where: line });
  const quantity = new Prisma.Decimal(input.quantity);
  const available = level ? availableStock(level.quantity, level.reservedQuantity) : new Prisma.Decimal(0);
  if (!level || available.lt(quantity)) {
    throw conflict(`Only ${available.toFixed(3)} of ${product.name} is available to reserve`);
  }
  const reservation = await tx.inventoryReservation.create({
    data: {
      ...line,
      quantity,
      expiresAt: input.expiresAt ?? null,
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      notes: input.notes ?? null,
      createdById: actor.userId,
    },
  });
  await tx.stockLevel.update({ where: { id: level.id }, data: { reservedQuantity: { increment: quantity } } });
  await writeAudit(
    {
      businessId: actor.businessId,
      userId: actor.userId,
      action: "reservation.create",
      entityType: "InventoryReservation",
      entityId: reservation.id,
      metadata: { quantity: quantity.toFixed(3) },
      ipAddress: actor.ipAddress,
    },
    tx,
  );
  return reservation;
}

/** releaseReservation inside the caller's transaction (cancelling a sales order). */
export function releaseReservationIn(tx: Prisma.TransactionClient, businessId: string, id: string) {
  return closeReservation(tx, businessId, id, "RELEASED");
}

async function closeReservation(
  tx: Prisma.TransactionClient,
  businessId: string,
  id: string,
  status: "RELEASED" | "CONSUMED",
) {
  const reservation = await repo.findReservationOr404(tx, businessId, id);
  await lockStockLines(tx, [reservation]);
  const claimed = await tx.inventoryReservation.updateMany({
    where: { id: reservation.id, status: "ACTIVE" },
    data: { status, closedAt: new Date() },
  });
  if (claimed.count === 0) {
    const current = await tx.inventoryReservation.findUniqueOrThrow({ where: { id: reservation.id } });
    throw conflict(`This reservation is already ${current.status}`);
  }
  await tx.stockLevel.updateMany({
    where: {
      businessId,
      warehouseId: reservation.warehouseId,
      productId: reservation.productId,
      variantId: reservation.variantId,
    },
    data: { reservedQuantity: { decrement: reservation.quantity } },
  });
  return tx.inventoryReservation.findUniqueOrThrow({ where: { id: reservation.id } });
}

export function releaseReservation(actor: Actor, id: string) {
  return prisma.$transaction(async (tx) => {
    const released = await closeReservation(tx, actor.businessId, id, "RELEASED");
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "reservation.release",
        entityType: "InventoryReservation",
        entityId: released.id,
        ipAddress: actor.ipAddress,
      },
      tx,
    );
    return released;
  });
}

/**
 * For the document that fulfils a reservation (Phase 4 sales orders): marks
 * it consumed and frees the reserved quantity, inside the caller's
 * transaction, right before the caller issues the stock.
 */
export function consumeReservation(tx: Prisma.TransactionClient, businessId: string, id: string) {
  return closeReservation(tx, businessId, id, "CONSUMED");
}

// -------------------------------------------------------------- locations

export function createLocation(actor: Actor, input: z.infer<typeof createWarehouseLocationSchema>) {
  return prisma.$transaction(async (tx) => {
    const warehouse = await repo.findWarehouseOr404(tx, actor.businessId, input.warehouseId);
    if (input.parentId) {
      const parent = await repo.findLocationOr404(tx, actor.businessId, input.parentId);
      if (parent.warehouseId !== warehouse.id) throw badRequest("The parent location is in another warehouse");
    }
    const taken = await tx.warehouseLocation.findFirst({ where: { warehouseId: warehouse.id, code: input.code } });
    if (taken) throw conflict("This warehouse already has a location with that code");
    return tx.warehouseLocation.create({
      data: {
        businessId: actor.businessId,
        warehouseId: warehouse.id,
        parentId: input.parentId ?? null,
        code: input.code,
        name: input.name,
        type: input.type,
      },
    });
  });
}

export function updateLocation(actor: Actor, id: string, input: z.infer<typeof updateWarehouseLocationSchema>) {
  return prisma.$transaction(async (tx) => {
    const location = await repo.findLocationOr404(tx, actor.businessId, id);
    if (input.parentId) {
      if (input.parentId === location.id) throw badRequest("A location cannot be inside itself");
      const parent = await repo.findLocationOr404(tx, actor.businessId, input.parentId);
      if (parent.warehouseId !== location.warehouseId) throw badRequest("The parent location is in another warehouse");
      // Walk up from the new parent: reaching this location would make a loop.
      let cursor: string | null = parent.parentId;
      for (let depth = 0; cursor && depth < 50; depth += 1) {
        if (cursor === location.id) throw badRequest("That would put the location inside its own child");
        cursor =
          (await tx.warehouseLocation.findUnique({ where: { id: cursor }, select: { parentId: true } }))?.parentId ??
          null;
      }
    }
    if (input.code && input.code !== location.code) {
      const taken = await tx.warehouseLocation.findFirst({
        where: { warehouseId: location.warehouseId, code: input.code },
      });
      if (taken) throw conflict("This warehouse already has a location with that code");
    }
    return tx.warehouseLocation.update({ where: { id: location.id }, data: input });
  });
}

// --------------------------------------------------------- reconciliation

export async function runReconciliation(actor: Actor) {
  const run = await runInventoryReconciliation(prisma, { businessId: actor.businessId, triggeredById: actor.userId });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "inventory.reconcile",
    entityType: "InventoryReconciliationRun",
    entityId: run.id,
    metadata: { status: run.status, issueCount: run.issueCount },
    ipAddress: actor.ipAddress,
  });
  return run;
}
