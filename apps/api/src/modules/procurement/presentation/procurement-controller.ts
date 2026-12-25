import type {
  PurchaseRequestDetail,
  PurchaseRequestStatus,
  SupplierInvoiceStatus,
  SupplierInvoiceSummary,
} from "@daljir/types";
import {
  approveSupplierInvoiceSchema,
  convertPurchaseRequestSchema,
  createPurchaseRequestSchema,
  createSupplierInvoiceSchema,
  decidePurchaseRequestSchema,
  updatePurchaseRequestSchema,
} from "@daljir/validation";
import { Prisma } from "@prisma/client";
import type { Request, Response } from "express";
import { clientIp } from "../../../lib/business-setup.js";
import { badRequest, forbidden } from "../../../lib/errors.js";
import { sendData } from "../../../lib/response.js";
import { paginationParams } from "../../inventory/mappers.js";
import * as service from "../application/procurement-service.js";
import type { InvoiceRow, RequestWithItems } from "../infrastructure/procurement-repository.js";

function actor(req: Request): service.ProcurementActor {
  if (!req.tenant || !req.auth) throw forbidden();
  return {
    businessId: req.tenant.businessId,
    userId: req.auth.userId,
    ipAddress: clientIp(req.ip),
    permissions: req.tenant.permissions,
  };
}

function id(req: Request) {
  const value = req.params.id;
  if (typeof value !== "string" || !value) throw badRequest("Missing id");
  return value;
}

const iso = (value: Date | null) => value?.toISOString() ?? null;
const money = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2));

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

function meta(page: { page: number; pageSize: number }, total: number) {
  return { page: page.page, pageSize: page.pageSize, total, totalPages: Math.ceil(total / page.pageSize) };
}

export function requestDto(request: RequestWithItems): PurchaseRequestDetail {
  const estimates = request.items.map((item) =>
    item.estimatedUnitCost ? item.estimatedUnitCost.times(item.quantity).toDecimalPlaces(2) : null,
  );
  const estimatedTotal = estimates.every((value) => value !== null)
    ? estimates.reduce((sum, value) => sum.plus(value!), new Prisma.Decimal(0))
    : null;
  return {
    id: request.id,
    warehouseId: request.warehouseId,
    warehouseName: request.warehouse?.name ?? null,
    requestNumber: request.requestNumber,
    status: request.status,
    neededBy: iso(request.neededBy),
    notes: request.notes,
    requestedById: request.requestedById,
    requestedByName: request.requestedBy?.fullName ?? null,
    submittedAt: iso(request.submittedAt),
    decidedByName: request.decidedBy?.fullName ?? null,
    decidedAt: iso(request.decidedAt),
    decisionNote: request.decisionNote,
    purchaseOrderId: request.purchaseOrderId,
    purchaseOrderNumber: request.purchaseOrder?.orderNumber ?? null,
    estimatedTotal: money(estimatedTotal),
    createdAt: request.createdAt.toISOString(),
    items: request.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.variant ? `${item.product.name} — ${item.variant.name}` : item.product.name,
      quantity: item.quantity.toFixed(3),
      estimatedUnitCost: money(item.estimatedUnitCost),
      notes: item.notes,
    })),
  };
}

export function invoiceDto(invoice: InvoiceRow): SupplierInvoiceSummary {
  return {
    id: invoice.id,
    supplierId: invoice.supplierId,
    supplierName: invoice.supplier?.name ?? null,
    purchaseId: invoice.purchaseId,
    purchaseNumber: invoice.purchase?.purchaseNumber ?? null,
    invoiceNumber: invoice.invoiceNumber,
    invoiceDate: invoice.invoiceDate.toISOString(),
    dueDate: iso(invoice.dueDate),
    billedAmount: invoice.billedAmount.toFixed(2),
    receivedAmount: invoice.receivedAmount.toFixed(2),
    orderedAmount: money(invoice.orderedAmount),
    variance: invoice.variance.toFixed(2),
    status: invoice.status,
    notes: invoice.notes,
    approvedAt: iso(invoice.approvedAt),
    createdAt: invoice.createdAt.toISOString(),
  };
}

const REQUEST_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "CONVERTED", "CANCELLED"] as const;
const INVOICE_STATUSES = ["MATCHED", "VARIANCE", "APPROVED"] as const;

export async function listRequests(req: Request, res: Response) {
  const page = paginationParams(req.query);
  const [rows, total] = await service.listRequests(
    actor(req),
    { status: oneOf<PurchaseRequestStatus>(req.query.status, REQUEST_STATUSES), mine: req.query.mine === "true" },
    page.skip,
    page.take,
  );
  return sendData(res, rows.map(requestDto), 200, meta(page, total));
}
export async function getRequest(req: Request, res: Response) {
  return sendData(res, requestDto(await service.getRequest(actor(req), id(req))));
}
export async function createRequest(req: Request, res: Response) {
  return sendData(
    res,
    requestDto(await service.createRequest(actor(req), createPurchaseRequestSchema.parse(req.body))),
    201,
  );
}
export async function updateRequest(req: Request, res: Response) {
  return sendData(
    res,
    requestDto(await service.updateRequest(actor(req), id(req), updatePurchaseRequestSchema.parse(req.body))),
  );
}
export function moveRequest(to: "SUBMITTED" | "APPROVED" | "REJECTED" | "CANCELLED") {
  return async (req: Request, res: Response) => {
    const { note } = decidePurchaseRequestSchema.parse(req.body ?? {});
    return sendData(res, requestDto(await service.moveRequest(actor(req), id(req), to, note)));
  };
}
export async function convertRequest(req: Request, res: Response) {
  const input = convertPurchaseRequestSchema.parse(req.body);
  return sendData(res, requestDto(await service.convertRequest(actor(req), id(req), input)));
}

export async function listInvoices(req: Request, res: Response) {
  const page = paginationParams(req.query);
  const [rows, total] = await service.listInvoices(
    actor(req),
    {
      status: oneOf<SupplierInvoiceStatus>(req.query.status, INVOICE_STATUSES),
      supplierId: typeof req.query.supplierId === "string" && req.query.supplierId ? req.query.supplierId : undefined,
    },
    page.skip,
    page.take,
  );
  return sendData(res, rows.map(invoiceDto), 200, meta(page, total));
}
export async function getInvoice(req: Request, res: Response) {
  return sendData(res, invoiceDto(await service.getInvoice(actor(req), id(req))));
}
export async function invoiceForPurchase(req: Request, res: Response) {
  const row = await service.invoiceForPurchase(actor(req), id(req));
  return sendData(res, row ? invoiceDto(row) : null);
}
export async function recordInvoice(req: Request, res: Response) {
  return sendData(
    res,
    invoiceDto(await service.recordInvoice(actor(req), createSupplierInvoiceSchema.parse(req.body))),
    201,
  );
}
export async function approveInvoice(req: Request, res: Response) {
  const { note } = approveSupplierInvoiceSchema.parse(req.body ?? {});
  return sendData(res, invoiceDto(await service.approveInvoice(actor(req), id(req), note)));
}
