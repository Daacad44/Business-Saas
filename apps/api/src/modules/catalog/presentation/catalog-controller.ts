import {
  addAttributeValueSchema,
  createBrandSchema,
  createProductAttributeSchema,
  createProductBarcodeSchema,
  createProductImageSchema,
  createProductUnitSchema,
  setBundleItemsSchema,
  updateBrandSchema,
  updateProductAttributeSchema,
} from "@daljir/validation";
import type { Prisma } from "@prisma/client";
import type { Request, Response } from "express";
import { clientIp } from "../../../lib/business-setup.js";
import { badRequest, forbidden } from "../../../lib/errors.js";
import { sendData } from "../../../lib/response.js";
import { canSeeCosts, money, qty, serializeProduct, serializeVariant, withoutCost } from "../../inventory/mappers.js";
import * as catalog from "../application/catalog-service.js";

function actor(req: Request): catalog.Actor {
  if (!req.tenant || !req.auth) throw forbidden();
  return { businessId: req.tenant.businessId, userId: req.auth.userId, ipAddress: clientIp(req.ip) };
}

function param(req: Request, name: string) {
  const value = req.params[name];
  if (typeof value !== "string" || !value) throw badRequest(`Missing ${name}`);
  return value;
}

function serializeBrand(brand: { _count?: { products: number } } & Record<string, unknown>) {
  const { _count, ...rest } = brand;
  return { ...rest, productCount: _count?.products ?? undefined };
}

function serializeProductUnit<T extends { conversionFactor: Prisma.Decimal; sellingPrice: Prisma.Decimal | null }>(
  row: T,
) {
  return { ...row, conversionFactor: row.conversionFactor.toFixed(6), sellingPrice: money(row.sellingPrice) };
}

function serializeBundleItem<T extends { quantity: Prisma.Decimal }>(row: T) {
  return { ...row, quantity: qty(row.quantity) };
}

// brands
export async function listBrands(req: Request, res: Response) {
  const status = req.query.status === "ACTIVE" || req.query.status === "ARCHIVED" ? req.query.status : undefined;
  const rows = await catalog.listBrands(actor(req).businessId, status);
  return sendData(res, rows.map(serializeBrand));
}
export async function createBrand(req: Request, res: Response) {
  return sendData(res, await catalog.createBrand(actor(req), createBrandSchema.parse(req.body)), 201);
}
export async function updateBrand(req: Request, res: Response) {
  return sendData(res, await catalog.updateBrand(actor(req), param(req, "id"), updateBrandSchema.parse(req.body)));
}
export async function archiveBrand(req: Request, res: Response) {
  return sendData(res, await catalog.updateBrand(actor(req), param(req, "id"), { status: "ARCHIVED" }));
}

// attributes
export async function listAttributes(req: Request, res: Response) {
  return sendData(res, await catalog.listAttributes(actor(req).businessId));
}
export async function createAttribute(req: Request, res: Response) {
  const input = createProductAttributeSchema.parse(req.body);
  return sendData(res, await catalog.createAttribute(actor(req), input), 201);
}
export async function updateAttribute(req: Request, res: Response) {
  const input = updateProductAttributeSchema.parse(req.body);
  return sendData(res, await catalog.updateAttribute(actor(req), param(req, "id"), input));
}
export async function deleteAttribute(req: Request, res: Response) {
  return sendData(res, await catalog.deleteAttribute(actor(req), param(req, "id")));
}
export async function addAttributeValue(req: Request, res: Response) {
  const input = addAttributeValueSchema.parse(req.body);
  return sendData(res, await catalog.addAttributeValue(actor(req), param(req, "id"), input), 201);
}
export async function removeAttributeValue(req: Request, res: Response) {
  return sendData(res, await catalog.removeAttributeValue(actor(req), param(req, "id"), param(req, "valueId")));
}

// barcode lookup (what the POS and stock screens call when something is scanned)
export async function lookup(req: Request, res: Response) {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  if (!code.trim()) throw badRequest("code is required");
  const found = await catalog.lookupBarcode(actor(req).businessId, code);
  const showCost = canSeeCosts(req);
  const product = serializeProduct(found.product);
  const variant = found.variant ? serializeVariant(found.variant) : null;
  return sendData(res, {
    code: found.code,
    product: showCost ? product : withoutCost(product),
    variant: variant && !showCost ? withoutCost(variant) : variant,
    packUnit: found.productUnit ? serializeProductUnit(found.productUnit) : null,
  });
}

// per product
export async function listBarcodes(req: Request, res: Response) {
  return sendData(res, await catalog.listBarcodes(actor(req).businessId, param(req, "productId")));
}
export async function addBarcode(req: Request, res: Response) {
  const input = createProductBarcodeSchema.parse(req.body);
  return sendData(res, await catalog.addBarcode(actor(req), param(req, "productId"), input), 201);
}
export async function removeBarcode(req: Request, res: Response) {
  return sendData(res, await catalog.removeBarcode(actor(req), param(req, "productId"), param(req, "id")));
}

export async function listImages(req: Request, res: Response) {
  return sendData(res, await catalog.listImages(actor(req).businessId, param(req, "productId")));
}
export async function addImage(req: Request, res: Response) {
  const input = createProductImageSchema.parse(req.body);
  return sendData(res, await catalog.addImage(actor(req), param(req, "productId"), input), 201);
}
export async function removeImage(req: Request, res: Response) {
  return sendData(res, await catalog.removeImage(actor(req), param(req, "productId"), param(req, "id")));
}

export async function listUnits(req: Request, res: Response) {
  const rows = await catalog.listUnits(actor(req).businessId, param(req, "productId"));
  return sendData(res, rows.map(serializeProductUnit));
}
export async function addUnit(req: Request, res: Response) {
  const input = createProductUnitSchema.parse(req.body);
  return sendData(res, serializeProductUnit(await catalog.addUnit(actor(req), param(req, "productId"), input)), 201);
}
export async function removeUnit(req: Request, res: Response) {
  return sendData(res, await catalog.removeUnit(actor(req), param(req, "productId"), param(req, "id")));
}

export async function getBundleItems(req: Request, res: Response) {
  const rows = await catalog.getBundleItems(actor(req).businessId, param(req, "productId"));
  return sendData(res, rows.map(serializeBundleItem));
}
export async function setBundleItems(req: Request, res: Response) {
  const input = setBundleItemsSchema.parse(req.body);
  const rows = await catalog.setBundleItems(actor(req), param(req, "productId"), input);
  return sendData(res, rows.map(serializeBundleItem));
}
