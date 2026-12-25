import type {
  ConvertPurchaseRequestInput,
  CreatePurchaseRequestInput,
  CreateSupplierInvoiceInput,
  UpdatePurchaseRequestInput,
} from "@daljir/validation";
import { Prisma, type PurchaseRequestStatus, type SupplierInvoiceStatus } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { conflict, forbidden, notFound } from "../../../lib/errors.js";
import { lockSupplier } from "../../../lib/locks.js";
import { prisma } from "../../../lib/prisma.js";
import { recalculateSupplierBalance } from "../../purchases/balance.service.js";
import { nextSequenceNumber } from "../../purchases/numbering.js";
import { insertPurchaseOrder } from "../../purchases/purchase-orders.service.js";
import { assertProductInBusiness } from "../../purchases/validators.js";
import { canMoveRequest, conversionCost, matchInvoice } from "../domain/procurement-policy.js";
import * as repo from "../infrastructure/procurement-repository.js";

export type ProcurementActor = {
  businessId: string;
  userId: string;
  ipAddress: string | null;
  permissions: readonly string[];
};

type Tx = Prisma.TransactionClient;
const D = (value: number) => new Prisma.Decimal(value);

async function audit(
  tx: Tx,
  actor: ProcurementActor,
  action: string,
  entityType: string,
  entityId: string,
  metadata?: Record<string, unknown>,
) {
  await writeAudit(
    {
      businessId: actor.businessId,
      userId: actor.userId,
      action,
      entityType,
      entityId,
      metadata: metadata as Prisma.InputJsonValue | undefined,
      ipAddress: actor.ipAddress,
    },
    tx,
  );
}

// -------------------------------------------------------- purchase requests

async function requestLines(tx: Tx, actor: ProcurementActor, items: CreatePurchaseRequestInput["items"]) {
  const rows = [];
  for (const item of items) {
    await assertProductInBusiness(tx, actor.businessId, item.productId, item.variantId ?? null);
    rows.push({
      businessId: actor.businessId,
      productId: item.productId,
      variantId: item.variantId ?? null,
      quantity: D(item.quantity),
      estimatedUnitCost: item.estimatedUnitCost === undefined ? null : D(item.estimatedUnitCost),
      notes: item.notes ?? null,
    });
  }
  return rows;
}

export function createRequest(actor: ProcurementActor, input: CreatePurchaseRequestInput) {
  return prisma.$transaction(async (tx) => {
    const warehouse = await tx.warehouse.findFirst({ where: { id: input.warehouseId, businessId: actor.businessId } });
    if (!warehouse) throw notFound("Warehouse not found");
    if (warehouse.status !== "ACTIVE") throw conflict("This warehouse is archived");
    const lines = await requestLines(tx, actor, input.items);
    const requestNumber = await nextSequenceNumber(tx, {
      businessId: actor.businessId,
      entity: "PRQ",
      count: () => tx.purchaseRequest.count({ where: { businessId: actor.businessId } }),
    });
    const request = await tx.purchaseRequest.create({
      data: {
        businessId: actor.businessId,
        warehouseId: warehouse.id,
        requestNumber,
        neededBy: input.neededBy ?? null,
        notes: input.notes ?? null,
        requestedById: actor.userId,
        items: { create: lines },
      },
    });
    await audit(tx, actor, "purchase_request.create", "PurchaseRequest", request.id, { requestNumber });
    return repo.findRequestOr404(tx, actor.businessId, request.id);
  });
}

/** A draft belongs to whoever wrote it; a manager may also change it. */
function assertOwnsDraft(actor: ProcurementActor, request: { requestedById: string | null }) {
  if (request.requestedById !== actor.userId && !actor.permissions.includes("purchases.approve")) {
    throw forbidden("Only the person who wrote this request can change it");
  }
}

export function updateRequest(actor: ProcurementActor, id: string, input: UpdatePurchaseRequestInput) {
  return prisma.$transaction(async (tx) => {
    const request = await repo.lockRequest(tx, actor.businessId, id);
    if (request.status !== "DRAFT") throw conflict("Only a draft request can be changed");
    assertOwnsDraft(actor, request);
    if (input.items) {
      const lines = await requestLines(tx, actor, input.items);
      await tx.purchaseRequestItem.deleteMany({ where: { requestId: request.id } });
      await tx.purchaseRequestItem.createMany({ data: lines.map((line) => ({ ...line, requestId: request.id })) });
    }
    await tx.purchaseRequest.update({
      where: { id: request.id },
      data: { neededBy: input.neededBy, notes: input.notes },
    });
    await audit(tx, actor, "purchase_request.update", "PurchaseRequest", request.id);
    return repo.findRequestOr404(tx, actor.businessId, request.id);
  });
}

/** Moves a request one step; approving and rejecting need `purchases.approve`. */
export function moveRequest(
  actor: ProcurementActor,
  id: string,
  to: Extract<PurchaseRequestStatus, "SUBMITTED" | "APPROVED" | "REJECTED" | "CANCELLED">,
  note?: string,
) {
  return prisma.$transaction(async (tx) => {
    const request = await repo.lockRequest(tx, actor.businessId, id);
    if (!canMoveRequest(request.status, to)) throw conflict(`A ${request.status} request cannot become ${to}`);
    const deciding = to === "APPROVED" || to === "REJECTED";
    if (deciding && !actor.permissions.includes("purchases.approve")) throw forbidden();
    if (deciding && request.requestedById === actor.userId && !actor.permissions.includes("settings.manage")) {
      // Separation of duties: nobody approves their own request, except the owner of a small shop.
      throw forbidden("Someone else must approve your own request");
    }
    // Submitting or cancelling: the requester, or someone who may approve.
    if (to === "SUBMITTED" || to === "CANCELLED") assertOwnsDraft(actor, request);
    await tx.purchaseRequest.update({
      where: { id: request.id },
      data: {
        status: to,
        ...(to === "SUBMITTED" ? { submittedAt: new Date() } : {}),
        ...(deciding ? { decidedById: actor.userId, decidedAt: new Date(), decisionNote: note ?? null } : {}),
        ...(to === "CANCELLED" && note ? { decisionNote: note } : {}),
      },
    });
    await audit(
      tx,
      actor,
      `purchase_request.${to.toLowerCase()}`,
      "PurchaseRequest",
      request.id,
      note ? { note } : undefined,
    );
    return repo.findRequestOr404(tx, actor.businessId, request.id);
  });
}

/** An approved request becomes a DRAFT purchase order to the chosen supplier. */
export function convertRequest(actor: ProcurementActor, id: string, input: ConvertPurchaseRequestInput) {
  return prisma.$transaction(async (tx) => {
    const request = await repo.lockRequest(tx, actor.businessId, id);
    if (!canMoveRequest(request.status, "CONVERTED")) throw conflict(`A ${request.status} request cannot be ordered`);
    const given = new Map(input.costs.map((row) => [row.itemId, D(row.unitCost)]));
    const unknown = input.costs.find((row) => !request.items.some((item) => item.id === row.itemId));
    if (unknown) throw notFound("That line is not on this request");

    const items = [];
    for (const item of request.items) {
      const product = await tx.product.findUniqueOrThrow({
        where: { id: item.productId },
        select: { costPrice: true },
      });
      const variant = item.variantId
        ? await tx.productVariant.findUnique({ where: { id: item.variantId }, select: { costPrice: true } })
        : null;
      const cost = conversionCost(given.get(item.id), item.estimatedUnitCost, variant?.costPrice ?? product.costPrice);
      if (!cost) throw conflict(`Enter a unit cost for ${item.product.name}`);
      items.push({
        productId: item.productId,
        variantId: item.variantId ?? undefined,
        quantity: item.quantity.toNumber(),
        unitCost: cost.toNumber(),
      });
    }
    const order = await insertPurchaseOrder(tx, actor, {
      supplierId: input.supplierId,
      warehouseId: request.warehouseId,
      expectedAt: input.expectedAt ?? request.neededBy ?? undefined,
      notes: `From ${request.requestNumber}${request.notes ? `: ${request.notes}` : ""}`.slice(0, 500),
      items,
    });
    await tx.purchaseRequest.update({
      where: { id: request.id },
      data: { status: "CONVERTED", purchaseOrderId: order.id },
    });
    await audit(tx, actor, "purchase_request.convert", "PurchaseRequest", request.id, { purchaseOrderId: order.id });
    return repo.findRequestOr404(tx, actor.businessId, request.id);
  });
}

export function listRequests(
  actor: ProcurementActor,
  filter: { status?: PurchaseRequestStatus; mine?: boolean },
  skip: number,
  take: number,
) {
  const where: Prisma.PurchaseRequestWhereInput = {
    businessId: actor.businessId,
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.mine ? { requestedById: actor.userId } : {}),
  };
  return Promise.all([
    prisma.purchaseRequest.findMany({
      where,
      include: repo.requestInclude,
      orderBy: { createdAt: "desc" },
      skip,
      take,
    }),
    prisma.purchaseRequest.count({ where }),
  ]);
}

export function getRequest(actor: ProcurementActor, id: string) {
  return repo.findRequestOr404(prisma, actor.businessId, id);
}

// -------------------------------------------------------- supplier invoices

/**
 * Records the supplier's bill for a goods receipt and matches it against what
 * was received and ordered. A match changes nothing; a difference waits for
 * a manager before the amount owed moves.
 */
export function recordInvoice(actor: ProcurementActor, input: CreateSupplierInvoiceInput) {
  return prisma.$transaction(async (tx) => {
    const purchase = await tx.purchase.findFirst({
      where: { id: input.purchaseId, businessId: actor.businessId },
      include: { items: true, supplierInvoice: { select: { id: true } } },
    });
    if (!purchase) throw notFound("Goods receipt not found");
    await lockSupplier(tx, purchase.supplierId);
    await repo.lockPurchase(tx, purchase.id);
    if (purchase.status === "CANCELLED") throw conflict("This goods receipt is cancelled");
    if (purchase.supplierInvoice) throw conflict("This goods receipt already has a supplier invoice");
    const duplicate = await tx.supplierInvoice.findFirst({
      where: { businessId: actor.businessId, supplierId: purchase.supplierId, invoiceNumber: input.invoiceNumber },
    });
    if (duplicate) throw conflict(`Invoice ${input.invoiceNumber} from this supplier is already recorded`);

    const received = purchase.items
      .reduce((sum, item) => sum.plus(item.totalCost), new Prisma.Decimal(0))
      .plus(purchase.taxAmount);
    let ordered: Prisma.Decimal | null = null;
    if (purchase.purchaseOrderId) {
      const orderItems = await tx.purchaseOrderItem.findMany({ where: { orderId: purchase.purchaseOrderId } });
      ordered = purchase.items.reduce<Prisma.Decimal | null>((sum, item) => {
        if (sum === null) return null;
        const line = orderItems.find((row) => row.productId === item.productId && row.variantId === item.variantId);
        return line ? sum.plus(item.quantity.times(line.unitCost).toDecimalPlaces(2)) : null;
      }, new Prisma.Decimal(0));
      if (ordered) ordered = ordered.plus(purchase.taxAmount);
    }
    const billed = D(input.billedAmount);
    const match = matchInvoice({ billed, received, ordered });
    const invoice = await tx.supplierInvoice.create({
      data: {
        businessId: actor.businessId,
        supplierId: purchase.supplierId,
        purchaseId: purchase.id,
        invoiceNumber: input.invoiceNumber,
        invoiceDate: input.invoiceDate,
        dueDate: input.dueDate ?? null,
        billedAmount: billed,
        receivedAmount: received,
        orderedAmount: ordered,
        variance: match.variance,
        status: match.status,
        notes: input.notes ?? null,
        recordedById: actor.userId,
      },
      include: repo.invoiceInclude,
    });
    await audit(tx, actor, "supplier_invoice.record", "SupplierInvoice", invoice.id, {
      status: match.status,
      variance: match.variance.toFixed(2),
    });
    return invoice;
  });
}

/**
 * A manager accepts a bill that does not match. The amount owed for the
 * receipt moves by the difference, and the supplier's balance with it.
 */
export function approveInvoice(actor: ProcurementActor, id: string, note?: string) {
  return prisma.$transaction(async (tx) => {
    const existing = await repo.findInvoiceOr404(tx, actor.businessId, id);
    await lockSupplier(tx, existing.supplierId);
    await repo.lockPurchase(tx, existing.purchaseId);
    const claimed = await tx.supplierInvoice.updateMany({
      where: { id: existing.id, status: "VARIANCE" },
      data: { status: "APPROVED", approvedById: actor.userId, approvedAt: new Date() },
    });
    if (claimed.count === 0) throw conflict(`This invoice is ${existing.status}, not waiting for approval`);
    if (!existing.variance.isZero()) {
      const purchase = await tx.purchase.findUniqueOrThrow({ where: { id: existing.purchaseId } });
      const due = purchase.amountDue.plus(existing.variance);
      await tx.purchase.update({
        where: { id: purchase.id },
        data: {
          totalAmount: purchase.totalAmount.plus(existing.variance),
          amountDue: due.lt(0) ? new Prisma.Decimal(0) : due,
        },
      });
      await recalculateSupplierBalance(tx, { businessId: actor.businessId, supplierId: existing.supplierId });
    }
    await audit(tx, actor, "supplier_invoice.approve", "SupplierInvoice", existing.id, {
      variance: existing.variance.toFixed(2),
      ...(note ? { note } : {}),
    });
    return repo.findInvoiceOr404(tx, actor.businessId, existing.id);
  });
}

export function listInvoices(
  actor: ProcurementActor,
  filter: { status?: SupplierInvoiceStatus; supplierId?: string },
  skip: number,
  take: number,
) {
  const where: Prisma.SupplierInvoiceWhereInput = {
    businessId: actor.businessId,
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.supplierId ? { supplierId: filter.supplierId } : {}),
  };
  return Promise.all([
    prisma.supplierInvoice.findMany({
      where,
      include: repo.invoiceInclude,
      orderBy: { invoiceDate: "desc" },
      skip,
      take,
    }),
    prisma.supplierInvoice.count({ where }),
  ]);
}

export function getInvoice(actor: ProcurementActor, id: string) {
  return repo.findInvoiceOr404(prisma, actor.businessId, id);
}

export function invoiceForPurchase(actor: ProcurementActor, purchaseId: string) {
  return prisma.supplierInvoice.findFirst({
    where: { businessId: actor.businessId, purchaseId },
    include: repo.invoiceInclude,
  });
}
