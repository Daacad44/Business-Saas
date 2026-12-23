import type { Prisma } from "@prisma/client";
import { notFound } from "../../../lib/errors.js";

type Db = Prisma.TransactionClient;

/** Every lookup is scoped to the business; another tenant's id is a 404. */
export async function findProductOr404(db: Db, businessId: string, productId: string) {
  const product = await db.product.findFirst({ where: { id: productId, businessId } });
  if (!product) throw notFound("Product not found");
  return product;
}

export async function assertVariantOfProduct(db: Db, businessId: string, productId: string, variantId: string) {
  const variant = await db.productVariant.findFirst({
    where: { id: variantId, productId, businessId },
    select: { id: true },
  });
  if (!variant) throw notFound("Variant not found");
}

export function listBrands(db: Db, businessId: string, status?: "ACTIVE" | "ARCHIVED") {
  return db.brand.findMany({
    where: { businessId, ...(status ? { status } : {}) },
    orderBy: { name: "asc" },
    include: { _count: { select: { products: true } } },
  });
}

export async function findBrandOr404(db: Db, businessId: string, id: string) {
  const brand = await db.brand.findFirst({ where: { id, businessId } });
  if (!brand) throw notFound("Brand not found");
  return brand;
}

export function listAttributes(db: Db, businessId: string) {
  return db.productAttribute.findMany({
    where: { businessId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: { values: { orderBy: [{ sortOrder: "asc" }, { value: "asc" }] } },
  });
}

export async function findAttributeOr404(db: Db, businessId: string, id: string) {
  const attribute = await db.productAttribute.findFirst({
    where: { id, businessId },
    include: { values: { orderBy: [{ sortOrder: "asc" }, { value: "asc" }] } },
  });
  if (!attribute) throw notFound("Attribute not found");
  return attribute;
}

export function findBarcode(db: Db, businessId: string, code: string) {
  return db.productBarcode.findUnique({
    where: { businessId_code: { businessId, code } },
    include: {
      product: true,
      variant: true,
      productUnit: { include: { unit: { select: { id: true, name: true, symbol: true } } } },
    },
  });
}

export function listProductBarcodes(db: Db, businessId: string, productId: string) {
  return db.productBarcode.findMany({
    where: { businessId, productId },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
  });
}

export function listProductImages(db: Db, businessId: string, productId: string) {
  return db.productImage.findMany({
    where: { businessId, productId },
    orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
  });
}

export function listProductUnits(db: Db, businessId: string, productId: string) {
  return db.productUnit.findMany({
    where: { businessId, productId },
    include: { unit: { select: { id: true, name: true, symbol: true } } },
    orderBy: { conversionFactor: "asc" },
  });
}

export function listBundleItems(db: Db, businessId: string, bundleProductId: string) {
  return db.productBundleItem.findMany({
    where: { businessId, bundleProductId },
    include: {
      componentProduct: { select: { id: true, name: true, sku: true, trackStock: true } },
      componentVariant: { select: { id: true, name: true, sku: true } },
    },
    orderBy: { createdAt: "asc" },
  });
}

export function loadBundleComponents(db: Db, businessId: string, productIds: string[]) {
  return db.product.findMany({
    where: { businessId, id: { in: productIds } },
    select: {
      id: true,
      name: true,
      isBundle: true,
      status: true,
      trackingMethod: true,
      hasVariants: true,
      variants: { select: { id: true } },
    },
  });
}
