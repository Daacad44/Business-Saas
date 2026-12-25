import type {
  CancelSalesOrderInput,
  CreateSalesOrderInput,
  FulfilSalesOrderInput,
  UpdateSalesOrderInput,
} from "@daljir/validation";
import { Prisma, type SalesOrderStatus } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { AppError, conflict, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { lockStockLines } from "../../inventory/stock.service.js";
import { consumeReservation, releaseReservationIn, reserveStock } from "../../inventory-control/index.js";
import { recordSale } from "../../sales/application/sale-recorder.js";
import { priceCart, priceLine, withinDiscountLimit } from "../../sales/domain/pricing.js";
import { nextSequenceNumber } from "../../sales/numbering.js";
import { canTransition, isExpired, SALES_ORDER_REFERENCE } from "../domain/order-policy.js";
import * as repo from "../infrastructure/order-repository.js";

export type OrderActor = {
  businessId: string;
  userId: string;
  ipAddress: string | null;
  permissions: readonly string[];
};

const D = (value: number) => new Prisma.Decimal(value);

type Lines = CreateSalesOrderInput["items"];

/** Prices every line at today's catalogue price; the order keeps these prices until fulfilled. */
async function priceOrder(
  tx: Prisma.TransactionClient,
  actor: OrderActor,
  lines: Lines,
  order: { discountAmount?: number; discountPercent?: number },
) {
  const priced = [];
  for (const line of lines) {
    const product = await tx.product.findFirst({ where: { id: line.productId, businessId: actor.businessId } });
    if (!product) throw notFound("Product not found");
    if (product.status !== "ACTIVE") throw conflict(`${product.name} is archived and cannot be sold`);
    let unitPrice = product.sellingPrice;
    if (line.variantId) {
      const variant = await tx.productVariant.findFirst({
        where: { id: line.variantId, productId: product.id, businessId: actor.businessId },
      });
      if (!variant) throw notFound("Product variant not found");
      if (variant.status !== "ACTIVE") throw conflict(`${variant.name} is archived and cannot be sold`);
      unitPrice = variant.sellingPrice;
    } else if (product.hasVariants) {
      throw conflict(`Choose a variant of ${product.name}`);
    }
    const quantity = D(line.quantity);
    priced.push({
      productId: product.id,
      variantId: line.variantId ?? null,
      quantity,
      unitPrice,
      ...priceLine({
        unitPrice,
        quantity,
        taxRate: product.taxRate,
        discountAmount: D(line.discountAmount ?? 0),
        discountPercent: line.discountPercent === undefined ? undefined : D(line.discountPercent),
      }),
    });
  }
  const totals = priceCart(priced, {
    discountAmount: D(order.discountAmount ?? 0),
    discountPercent: order.discountPercent === undefined ? undefined : D(order.discountPercent),
  });
  if (!actor.permissions.includes("pos.discount_override") && totals.discountAmount.gt(0)) {
    const settings = await tx.businessSettings.findUnique({
      where: { businessId: actor.businessId },
      select: { maxDiscountPercent: true },
    });
    if (!withinDiscountLimit(totals, settings?.maxDiscountPercent ?? null)) {
      throw new AppError(
        403,
        "DISCOUNT_LIMIT_EXCEEDED",
        `Discounts above ${settings!.maxDiscountPercent!.toFixed(2)}% need a manager`,
      );
    }
  }
  return { lines: priced, totals };
}

function itemRows(businessId: string, salesOrderId: string, lines: Awaited<ReturnType<typeof priceOrder>>["lines"]) {
  return lines.map((line) => ({
    businessId,
    salesOrderId,
    productId: line.productId,
    variantId: line.variantId,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    discountAmount: line.discountAmount,
    taxAmount: line.taxAmount,
    totalAmount: line.totalAmount,
  }));
}

async function audit(
  tx: Prisma.TransactionClient,
  actor: OrderActor,
  action: string,
  orderId: string,
  metadata: Record<string, unknown>,
) {
  await writeAudit(
    {
      businessId: actor.businessId,
      userId: actor.userId,
      action,
      entityType: "SalesOrder",
      entityId: orderId,
      metadata: metadata as Prisma.InputJsonValue,
      ipAddress: actor.ipAddress,
    },
    tx,
  );
}

export function createOrder(actor: OrderActor, input: CreateSalesOrderInput) {
  return prisma.$transaction(async (tx) => {
    const warehouse = await tx.warehouse.findFirst({
      where: { id: input.warehouseId, businessId: actor.businessId, branchId: input.branchId },
      include: { branch: { select: { status: true } } },
    });
    if (!warehouse) throw notFound("Warehouse not found in this branch");
    if (warehouse.status !== "ACTIVE" || warehouse.branch.status !== "ACTIVE") {
      throw conflict("This branch or warehouse is archived");
    }
    if (input.customerId) {
      const customer = await tx.customer.findFirst({ where: { id: input.customerId, businessId: actor.businessId } });
      if (!customer) throw notFound("Customer not found");
    }
    const { lines, totals } = await priceOrder(tx, actor, input.items, input);
    const orderNumber = await nextSequenceNumber(tx, { businessId: actor.businessId, kind: "order", prefix: "SO" });
    const order = await tx.salesOrder.create({
      data: {
        businessId: actor.businessId,
        branchId: input.branchId,
        warehouseId: input.warehouseId,
        customerId: input.customerId ?? null,
        orderNumber,
        status: "QUOTATION",
        subtotal: totals.subtotal,
        discountAmount: totals.discountAmount,
        taxAmount: totals.taxAmount,
        totalAmount: totals.totalAmount,
        validUntil: input.validUntil ?? null,
        notes: input.notes ?? null,
        createdById: actor.userId,
      },
    });
    await tx.salesOrderItem.createMany({ data: itemRows(actor.businessId, order.id, lines) });
    await audit(tx, actor, "sales_order.create", order.id, { orderNumber, totalAmount: totals.totalAmount.toFixed(2) });
    return repo.findOrderOr404(tx, actor.businessId, order.id);
  });
}

/** Only a quotation can be edited; prices are taken again from today's catalogue. */
export function updateOrder(actor: OrderActor, id: string, input: UpdateSalesOrderInput) {
  return prisma.$transaction(async (tx) => {
    const order = await repo.lockOrder(tx, actor.businessId, id);
    if (order.status !== "QUOTATION") throw conflict("Only a quotation can be changed");
    if (input.customerId) {
      const customer = await tx.customer.findFirst({ where: { id: input.customerId, businessId: actor.businessId } });
      if (!customer) throw notFound("Customer not found");
    }
    const items: Lines =
      input.items ??
      order.items.map((item) => ({
        productId: item.productId,
        variantId: item.variantId ?? undefined,
        quantity: item.quantity.toNumber(),
        discountAmount: item.discountAmount.toNumber(),
      }));
    const lineDiscounts = order.items.reduce((sum, item) => sum.plus(item.discountAmount), new Prisma.Decimal(0));
    const { lines, totals } = await priceOrder(tx, actor, items, {
      discountAmount:
        input.discountAmount ??
        (input.discountPercent === undefined ? order.discountAmount.minus(lineDiscounts).toNumber() : 0),
      discountPercent: input.discountPercent,
    });
    await tx.salesOrderItem.deleteMany({ where: { salesOrderId: order.id } });
    await tx.salesOrderItem.createMany({ data: itemRows(actor.businessId, order.id, lines) });
    await tx.salesOrder.update({
      where: { id: order.id },
      data: {
        customerId: input.customerId === undefined ? undefined : input.customerId,
        subtotal: totals.subtotal,
        discountAmount: totals.discountAmount,
        taxAmount: totals.taxAmount,
        totalAmount: totals.totalAmount,
        validUntil: input.validUntil === undefined ? undefined : input.validUntil,
        notes: input.notes === undefined ? undefined : input.notes,
      },
    });
    await audit(tx, actor, "sales_order.update", order.id, { totalAmount: totals.totalAmount.toFixed(2) });
    return repo.findOrderOr404(tx, actor.businessId, order.id);
  });
}

function assertCanMove(order: { status: SalesOrderStatus; validUntil: Date | null }, to: SalesOrderStatus) {
  if (!canTransition(order.status, to)) throw conflict(`A ${order.status} order cannot become ${to}`);
  if (to !== "CANCELLED" && isExpired(order)) throw conflict("This quotation has expired. Update its validity first.");
}

/** QUOTATION -> CONFIRMED: every stock line is reserved so it cannot be sold to someone else. */
export function confirmOrder(actor: OrderActor, id: string) {
  return prisma.$transaction(async (tx) => {
    const order = await repo.lockOrder(tx, actor.businessId, id);
    assertCanMove(order, "CONFIRMED");
    const stockLines = [];
    for (const item of order.items) {
      const product = await tx.product.findUniqueOrThrow({
        where: { id: item.productId },
        select: { trackStock: true, isBundle: true },
      });
      if (product.trackStock && !product.isBundle) stockLines.push(item);
    }
    // All lines at once, sorted, before any reservation takes its own lock.
    await lockStockLines(
      tx,
      stockLines.map((item) => ({
        businessId: actor.businessId,
        warehouseId: order.warehouseId,
        productId: item.productId,
        variantId: item.variantId,
      })),
    );
    for (const item of stockLines) {
      const reservation = await reserveStock(tx, actor, {
        warehouseId: order.warehouseId,
        productId: item.productId,
        variantId: item.variantId ?? undefined,
        quantity: item.quantity.toNumber(),
        referenceType: SALES_ORDER_REFERENCE,
        referenceId: order.id,
        notes: `Reserved for ${order.orderNumber}`,
      });
      await tx.salesOrderItem.update({ where: { id: item.id }, data: { reservationId: reservation.id } });
    }
    await tx.salesOrder.update({ where: { id: order.id }, data: { status: "CONFIRMED", confirmedAt: new Date() } });
    await audit(tx, actor, "sales_order.confirm", order.id, { reservedLines: stockLines.length });
    return repo.findOrderOr404(tx, actor.businessId, order.id);
  });
}

export function cancelOrder(actor: OrderActor, id: string, input: CancelSalesOrderInput) {
  return prisma.$transaction(async (tx) => {
    const order = await repo.lockOrder(tx, actor.businessId, id);
    assertCanMove(order, "CANCELLED");
    for (const item of order.items) {
      if (!item.reservationId) continue;
      const reservation = await tx.inventoryReservation.findUnique({ where: { id: item.reservationId } });
      // A reservation may already have expired or been released by hand.
      if (reservation?.status === "ACTIVE") await releaseReservationIn(tx, actor.businessId, reservation.id);
    }
    await tx.salesOrder.update({
      where: { id: order.id },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: input.reason },
    });
    await audit(tx, actor, "sales_order.cancel", order.id, { reason: input.reason });
    return repo.findOrderOr404(tx, actor.businessId, order.id);
  });
}

/**
 * Turns the order into a sale at the quoted prices: releases its
 * reservations into the sale's own stock movements, issues the invoice, takes
 * whatever is paid now and puts the rest on the customer's account.
 */
export async function fulfilOrder(actor: OrderActor, id: string, input: FulfilSalesOrderInput) {
  return prisma.$transaction(async (tx) => {
    const order = await repo.lockOrder(tx, actor.businessId, id);
    assertCanMove(order, "FULFILLED");
    const lineDiscounts = order.items.reduce((sum, item) => sum.plus(item.discountAmount), new Prisma.Decimal(0));

    const result = await recordSale(
      tx,
      {
        businessId: actor.businessId,
        userId: actor.userId,
        ipAddress: actor.ipAddress,
        // The discount was checked when the order was quoted.
        canOverrideDiscount: true,
      },
      {
        channel: "SALES_ORDER",
        branchId: order.branchId,
        warehouseId: order.warehouseId,
        customerId: order.customerId,
        items: order.items.map((item) => ({
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
          discountAmount: item.discountAmount,
          overrideUnitPrice: item.unitPrice,
        })),
        discountAmount: order.discountAmount.minus(lineDiscounts),
        notes: input.notes ?? order.notes,
        dueDate: input.dueDate,
        settle: {
          mode: "tenders",
          tenders: input.tenders.map((tender) => ({
            method: tender.method,
            amount: D(tender.amount),
            reference: tender.reference ?? null,
          })),
        },
        priceCheck: "ignore",
        salesOrderId: order.id,
        beforeStock: async (inner) => {
          for (const item of order.items) {
            if (!item.reservationId) continue;
            const reservation = await inner.inventoryReservation.findUnique({ where: { id: item.reservationId } });
            if (reservation?.status === "ACTIVE") await consumeReservation(inner, actor.businessId, reservation.id);
          }
        },
      },
    );
    await tx.salesOrder.update({ where: { id: order.id }, data: { status: "FULFILLED", fulfilledAt: new Date() } });
    await audit(tx, actor, "sales_order.fulfil", order.id, { saleId: result.sale.id });
    return { order: await repo.findOrderOr404(tx, actor.businessId, order.id), saleId: result.sale.id };
  });
}

export function listOrders(
  actor: OrderActor,
  filter: { status?: SalesOrderStatus; customerId?: string; search?: string },
  skip: number,
  take: number,
) {
  const where: Prisma.SalesOrderWhereInput = {
    businessId: actor.businessId,
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.customerId ? { customerId: filter.customerId } : {}),
    ...(filter.search ? { orderNumber: { contains: filter.search, mode: "insensitive" } } : {}),
  };
  return Promise.all([
    prisma.salesOrder.findMany({ where, include: repo.orderInclude, orderBy: { createdAt: "desc" }, skip, take }),
    prisma.salesOrder.count({ where }),
  ]);
}

export function getOrder(actor: OrderActor, id: string) {
  return repo.findOrderOr404(prisma, actor.businessId, id);
}
