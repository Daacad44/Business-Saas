import {
  cancelSalesOrderSchema,
  createSalesOrderSchema,
  fulfilSalesOrderSchema,
  updateSalesOrderSchema,
} from "@daljir/validation";
import type { SalesOrderDetail } from "@daljir/types";
import type { SalesOrderStatus } from "@prisma/client";
import type { Request, Response } from "express";
import { clientIp } from "../../../lib/business-setup.js";
import { badRequest, forbidden } from "../../../lib/errors.js";
import { sendData } from "../../../lib/response.js";
import { paginationParams } from "../../inventory/mappers.js";
import * as service from "../application/order-service.js";
import type { OrderWithItems } from "../infrastructure/order-repository.js";

function actor(req: Request): service.OrderActor {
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

export function orderDto(order: OrderWithItems): SalesOrderDetail {
  return {
    id: order.id,
    branchId: order.branchId,
    warehouseId: order.warehouseId,
    customerId: order.customerId,
    customerName: order.customer?.fullName ?? null,
    orderNumber: order.orderNumber,
    status: order.status,
    subtotal: order.subtotal.toFixed(2),
    discountAmount: order.discountAmount.toFixed(2),
    taxAmount: order.taxAmount.toFixed(2),
    totalAmount: order.totalAmount.toFixed(2),
    validUntil: iso(order.validUntil),
    notes: order.notes,
    confirmedAt: iso(order.confirmedAt),
    fulfilledAt: iso(order.fulfilledAt),
    cancelledAt: iso(order.cancelledAt),
    cancelReason: order.cancelReason,
    saleId: order.sale?.id ?? null,
    createdAt: order.createdAt.toISOString(),
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.variant ? `${item.product.name} — ${item.variant.name}` : item.product.name,
      quantity: item.quantity.toFixed(3),
      unitPrice: item.unitPrice.toFixed(2),
      discountAmount: item.discountAmount.toFixed(2),
      taxAmount: item.taxAmount.toFixed(2),
      totalAmount: item.totalAmount.toFixed(2),
      reservationId: item.reservationId,
    })),
  };
}

const STATUSES = ["QUOTATION", "CONFIRMED", "FULFILLED", "CANCELLED"] as const;

export async function list(req: Request, res: Response) {
  const page = paginationParams(req.query);
  const status = STATUSES.find((value) => value === req.query.status) as SalesOrderStatus | undefined;
  const [rows, total] = await service.listOrders(
    actor(req),
    {
      status,
      customerId: typeof req.query.customerId === "string" ? req.query.customerId : undefined,
      search: typeof req.query.search === "string" && req.query.search.trim() ? req.query.search.trim() : undefined,
    },
    page.skip,
    page.take,
  );
  return sendData(res, rows.map(orderDto), 200, {
    page: page.page,
    pageSize: page.pageSize,
    total,
    totalPages: Math.ceil(total / page.pageSize),
  });
}

export async function get(req: Request, res: Response) {
  return sendData(res, orderDto(await service.getOrder(actor(req), id(req))));
}
export async function create(req: Request, res: Response) {
  return sendData(res, orderDto(await service.createOrder(actor(req), createSalesOrderSchema.parse(req.body))), 201);
}
export async function update(req: Request, res: Response) {
  return sendData(
    res,
    orderDto(await service.updateOrder(actor(req), id(req), updateSalesOrderSchema.parse(req.body))),
  );
}
export async function confirm(req: Request, res: Response) {
  return sendData(res, orderDto(await service.confirmOrder(actor(req), id(req))));
}
export async function cancel(req: Request, res: Response) {
  return sendData(
    res,
    orderDto(await service.cancelOrder(actor(req), id(req), cancelSalesOrderSchema.parse(req.body))),
  );
}
export async function fulfil(req: Request, res: Response) {
  const result = await service.fulfilOrder(actor(req), id(req), fulfilSalesOrderSchema.parse(req.body));
  return sendData(res, { ...orderDto(result.order), saleId: result.saleId }, 201);
}
