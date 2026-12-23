import {
  createReservationSchema,
  createStockCountSchema,
  createWarehouseLocationSchema,
  updateStockCountItemsSchema,
  updateWarehouseLocationSchema,
} from "@daljir/validation";
import type { Prisma, ReservationStatus, StockCountStatus } from "@prisma/client";
import type { Request, Response } from "express";
import { clientIp } from "../../../lib/business-setup.js";
import { badRequest, forbidden } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { sendData } from "../../../lib/response.js";
import { paginationParams, qty } from "../../inventory/mappers.js";
import * as reservations from "../application/reservation-service.js";
import * as counts from "../application/stock-count-service.js";
import * as repo from "../infrastructure/control-repository.js";
import type { CountWithItems } from "../infrastructure/control-repository.js";

function actor(req: Request): counts.Actor {
  if (!req.tenant || !req.auth) throw forbidden();
  return { businessId: req.tenant.businessId, userId: req.auth.userId, ipAddress: clientIp(req.ip) };
}

function param(req: Request, name: string) {
  const value = req.params[name];
  if (typeof value !== "string" || !value) throw badRequest(`Missing ${name}`);
  return value;
}

function text(value: unknown) {
  return typeof value === "string" && value ? value : undefined;
}

function serializeCount(count: CountWithItems) {
  return {
    ...count,
    items: count.items.map((item) => {
      const counted = item.countedQuantity;
      return {
        ...item,
        expectedQuantity: qty(item.expectedQuantity),
        countedQuantity: qty(counted),
        postedSystemQuantity: qty(item.postedSystemQuantity),
        /** Counted minus expected, for the review screen. Posting uses the system figure at posting time. */
        variance: counted ? qty(counted.minus(item.expectedQuantity)) : null,
      };
    }),
  };
}

function serializeReservation<T extends { quantity: Prisma.Decimal }>(row: T) {
  return { ...row, quantity: qty(row.quantity) };
}

// counts
export async function listCounts(req: Request, res: Response) {
  const { businessId } = actor(req);
  const { page, pageSize, skip, take } = paginationParams(req.query);
  const status = text(req.query.status) as StockCountStatus | undefined;
  const warehouseId = text(req.query.warehouseId);
  const [total, rows] = await repo.listCounts(
    prisma,
    businessId,
    { ...(status ? { status } : {}), ...(warehouseId ? { warehouseId } : {}) },
    skip,
    take,
  );
  return sendData(
    res,
    rows.map(({ _count, ...row }) => ({ ...row, itemCount: _count.items })),
    200,
    { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
  );
}
export async function getCount(req: Request, res: Response) {
  return sendData(res, serializeCount(await repo.findCountOr404(prisma, actor(req).businessId, param(req, "id"))));
}
export async function createCount(req: Request, res: Response) {
  const input = createStockCountSchema.parse(req.body);
  return sendData(res, serializeCount(await counts.createCount(actor(req), input)), 201);
}
export async function recordCounts(req: Request, res: Response) {
  const input = updateStockCountItemsSchema.parse(req.body);
  return sendData(res, serializeCount(await counts.recordCounts(actor(req), param(req, "id"), input)));
}
export async function postCount(req: Request, res: Response) {
  return sendData(res, serializeCount(await counts.postCount(actor(req), param(req, "id"))));
}
export async function cancelCount(req: Request, res: Response) {
  return sendData(res, serializeCount(await counts.cancelCount(actor(req), param(req, "id"))));
}

// reservations
export async function listReservations(req: Request, res: Response) {
  const { businessId } = actor(req);
  const { page, pageSize, skip, take } = paginationParams(req.query);
  const status = text(req.query.status) as ReservationStatus | undefined;
  const where: Prisma.InventoryReservationWhereInput = {
    businessId,
    ...(status ? { status } : {}),
    ...(text(req.query.warehouseId) ? { warehouseId: text(req.query.warehouseId) } : {}),
    ...(text(req.query.productId) ? { productId: text(req.query.productId) } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.inventoryReservation.count({ where }),
    prisma.inventoryReservation.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take,
      include: {
        product: { select: { id: true, name: true, sku: true } },
        variant: { select: { id: true, name: true } },
      },
    }),
  ]);
  return sendData(res, rows.map(serializeReservation), 200, {
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
}
export async function createReservation(req: Request, res: Response) {
  const input = createReservationSchema.parse(req.body);
  return sendData(res, serializeReservation(await reservations.createReservation(actor(req), input)), 201);
}
export async function releaseReservation(req: Request, res: Response) {
  return sendData(res, serializeReservation(await reservations.releaseReservation(actor(req), param(req, "id"))));
}

// locations
export async function listLocations(req: Request, res: Response) {
  const { businessId } = actor(req);
  const warehouseId = text(req.query.warehouseId);
  const rows = await prisma.warehouseLocation.findMany({
    where: { businessId, ...(warehouseId ? { warehouseId } : {}) },
    orderBy: [{ warehouseId: "asc" }, { code: "asc" }],
  });
  return sendData(res, rows);
}
export async function createLocation(req: Request, res: Response) {
  const input = createWarehouseLocationSchema.parse(req.body);
  return sendData(res, await reservations.createLocation(actor(req), input), 201);
}
export async function updateLocation(req: Request, res: Response) {
  const input = updateWarehouseLocationSchema.parse(req.body);
  return sendData(res, await reservations.updateLocation(actor(req), param(req, "id"), input));
}

// reconciliation
type StoredIssue = { productId: string | null; warehouseId: string | null; batchId: string | null };

/** Issues are stored with ids only; attach the names people need to act on them. */
async function withNames<T extends { issues: Prisma.JsonValue }>(businessId: string, runs: T[]) {
  const all = runs.flatMap((run) => (Array.isArray(run.issues) ? (run.issues as unknown as StoredIssue[]) : []));
  const ids = (key: keyof StoredIssue) => [
    ...new Set(all.map((issue) => issue[key]).filter((id): id is string => Boolean(id))),
  ];
  const [products, warehouses, batches] = await Promise.all([
    prisma.product.findMany({
      where: { businessId, id: { in: ids("productId") } },
      select: { id: true, name: true, sku: true },
    }),
    prisma.warehouse.findMany({
      where: { businessId, id: { in: ids("warehouseId") } },
      select: { id: true, name: true },
    }),
    prisma.batch.findMany({
      where: { businessId, id: { in: ids("batchId") } },
      select: { id: true, batchNumber: true },
    }),
  ]);
  const product = new Map(products.map((row) => [row.id, row]));
  const warehouse = new Map(warehouses.map((row) => [row.id, row.name]));
  const batch = new Map(batches.map((row) => [row.id, row.batchNumber]));
  return runs.map((run) => ({
    ...run,
    issues: (Array.isArray(run.issues) ? (run.issues as unknown as StoredIssue[]) : []).map((issue) => ({
      ...issue,
      productName: issue.productId ? (product.get(issue.productId)?.name ?? null) : null,
      productSku: issue.productId ? (product.get(issue.productId)?.sku ?? null) : null,
      warehouseName: issue.warehouseId ? (warehouse.get(issue.warehouseId) ?? null) : null,
      batchNumber: issue.batchId ? (batch.get(issue.batchId) ?? null) : null,
    })),
  }));
}

export async function listReconciliationRuns(req: Request, res: Response) {
  const { businessId } = actor(req);
  const rows = await prisma.inventoryReconciliationRun.findMany({
    where: { businessId },
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  return sendData(res, await withNames(businessId, rows));
}
export async function runReconciliation(req: Request, res: Response) {
  const who = actor(req);
  const [run] = await withNames(who.businessId, [await reservations.runReconciliation(who)]);
  return sendData(res, run, 201);
}
