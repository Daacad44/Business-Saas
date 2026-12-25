import { createPurchaseOrderSchema, type CreatePurchaseOrderInput } from "@daljir/validation";
import { Prisma, type PurchaseOrderStatus } from "@prisma/client";
import type { Request, Response } from "express";
import { writeAudit } from "../../lib/audit.js";
import { clientIp } from "../../lib/business-setup.js";
import { conflict, forbidden, notFound } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";
import { nextSequenceNumber } from "./numbering.js";
import { parsePagination, paginationMeta } from "./pagination.js";
import { serializePurchaseOrder, serializePurchaseOrderItem } from "./serialize.js";
import { assertProductInBusiness, assertSupplierInBusiness, assertWarehouseInBusiness } from "./validators.js";

function assertTenant(req: Request) {
  if (!req.tenant || !req.auth) {
    throw forbidden();
  }
  return { tenant: req.tenant, auth: req.auth };
}

async function findOrderOr404(businessId: string, orderId: string) {
  const order = await prisma.purchaseOrder.findFirst({
    where: { id: orderId, businessId },
    include: { items: true },
  });
  if (!order) {
    throw notFound("Purchase order not found");
  }
  return order;
}

/** Changes status only if the order is still in one of `from`, so a cancel cannot race a goods receipt. */
async function transitionOrder(id: string, from: PurchaseOrderStatus[], to: PurchaseOrderStatus) {
  const changed = await prisma.purchaseOrder.updateMany({
    where: { id, status: { in: from } },
    data: { status: to },
  });
  if (changed.count === 0) {
    throw conflict("The purchase order was changed by someone else. Reload and try again.");
  }
  return prisma.purchaseOrder.findUniqueOrThrow({ where: { id } });
}

export async function listPurchaseOrders(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const pagination = parsePagination(req);
  const supplierId = typeof req.query.supplierId === "string" ? req.query.supplierId : undefined;
  const warehouseId = typeof req.query.warehouseId === "string" ? req.query.warehouseId : undefined;
  const status = typeof req.query.status === "string" ? (req.query.status as PurchaseOrderStatus) : undefined;

  const where: Prisma.PurchaseOrderWhereInput = {
    businessId: tenant.businessId,
    ...(supplierId ? { supplierId } : {}),
    ...(warehouseId ? { warehouseId } : {}),
    ...(status ? { status } : {}),
  };

  const [orders, total] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: pagination.skip,
      take: pagination.take,
    }),
    prisma.purchaseOrder.count({ where }),
  ]);

  return sendData(res, orders.map(serializePurchaseOrder), 200, paginationMeta(pagination, total));
}

export async function getPurchaseOrder(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const order = await findOrderOr404(tenant.businessId, req.params.id as string);
  return sendData(res, {
    ...serializePurchaseOrder(order),
    items: order.items.map(serializePurchaseOrderItem),
  });
}

/**
 * Creates a PurchaseOrder + PurchaseOrderItem rows. This is a non-inventory
 * commitment: it NEVER calls `applyStockMovement` and never touches
 * `StockLevel`/`StockMovement`. Stock only moves when the order is later
 * received via `POST /purchases` (goods receipt).
 */
/**
 * Writes a DRAFT purchase order inside the caller's transaction. Used by the
 * endpoint below and by converting an approved purchase request.
 */
export async function insertPurchaseOrder(
  tx: Prisma.TransactionClient,
  actor: { businessId: string; userId: string; ipAddress: string | null },
  input: CreatePurchaseOrderInput,
) {
  await assertSupplierInBusiness(tx, actor.businessId, input.supplierId);
  await assertWarehouseInBusiness(tx, actor.businessId, input.warehouseId);

  let subtotal = new Prisma.Decimal(0);
  const lineData: Array<{
    productId: string;
    variantId: string | null;
    quantity: Prisma.Decimal;
    unitCost: Prisma.Decimal;
    totalCost: Prisma.Decimal;
  }> = [];

  for (const item of input.items) {
    await assertProductInBusiness(tx, actor.businessId, item.productId, item.variantId ?? null);
    const quantity = new Prisma.Decimal(item.quantity);
    const unitCost = new Prisma.Decimal(item.unitCost);
    const totalCost = quantity.times(unitCost).toDecimalPlaces(2);
    subtotal = subtotal.plus(totalCost);
    lineData.push({ productId: item.productId, variantId: item.variantId ?? null, quantity, unitCost, totalCost });
  }

  const taxAmount = new Prisma.Decimal(0);
  const totalAmount = subtotal.plus(taxAmount);

  const orderNumber = await nextSequenceNumber(tx, {
    businessId: actor.businessId,
    entity: "PO",
    count: () => tx.purchaseOrder.count({ where: { businessId: actor.businessId } }),
  });

  const order = await tx.purchaseOrder.create({
    data: {
      businessId: actor.businessId,
      supplierId: input.supplierId,
      warehouseId: input.warehouseId,
      orderNumber,
      status: "DRAFT",
      subtotal,
      taxAmount,
      totalAmount,
      expectedAt: input.expectedAt,
      orderedById: actor.userId,
      notes: input.notes,
      items: {
        create: lineData.map((line) => ({
          businessId: actor.businessId,
          productId: line.productId,
          variantId: line.variantId,
          quantity: line.quantity,
          unitCost: line.unitCost,
          totalCost: line.totalCost,
        })),
      },
    },
    include: { items: true },
  });

  await writeAudit(
    {
      businessId: actor.businessId,
      userId: actor.userId,
      action: "purchase_order.create",
      entityType: "PurchaseOrder",
      entityId: order.id,
      ipAddress: actor.ipAddress,
    },
    tx,
  );

  return order;
}

export async function createPurchaseOrder(req: Request, res: Response) {
  const { tenant, auth } = assertTenant(req);
  const input = createPurchaseOrderSchema.parse(req.body);
  const result = await prisma.$transaction((tx) =>
    insertPurchaseOrder(tx, { businessId: tenant.businessId, userId: auth.userId, ipAddress: clientIp(req.ip) }, input),
  );
  return sendData(res, { ...serializePurchaseOrder(result), items: result.items.map(serializePurchaseOrderItem) }, 201);
}

export async function approvePurchaseOrder(req: Request, res: Response) {
  const { tenant, auth } = assertTenant(req);
  const order = await findOrderOr404(tenant.businessId, req.params.id as string);

  if (order.status !== "DRAFT") {
    throw conflict(`Cannot approve a purchase order in status ${order.status}`);
  }

  const updated = await transitionOrder(order.id, ["DRAFT"], "SENT");

  await writeAudit({
    businessId: tenant.businessId,
    userId: auth.userId,
    action: "purchase_order.approve",
    entityType: "PurchaseOrder",
    entityId: updated.id,
    ipAddress: clientIp(req.ip),
  });

  return sendData(res, serializePurchaseOrder(updated));
}

export async function cancelPurchaseOrder(req: Request, res: Response) {
  const { tenant, auth } = assertTenant(req);
  const order = await findOrderOr404(tenant.businessId, req.params.id as string);

  if (order.status === "RECEIVED" || order.status === "PARTIALLY_RECEIVED" || order.status === "CANCELLED") {
    throw conflict(`Cannot cancel a purchase order in status ${order.status}`);
  }

  const updated = await transitionOrder(order.id, ["DRAFT", "SENT"], "CANCELLED");

  await writeAudit({
    businessId: tenant.businessId,
    userId: auth.userId,
    action: "purchase_order.cancel",
    entityType: "PurchaseOrder",
    entityId: updated.id,
    ipAddress: clientIp(req.ip),
  });

  return sendData(res, serializePurchaseOrder(updated));
}
