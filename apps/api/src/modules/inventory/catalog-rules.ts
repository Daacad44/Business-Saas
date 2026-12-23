import { Prisma, type TrackingMethod } from "@prisma/client";
import { badRequest, conflict, notFound } from "../../lib/errors.js";

/**
 * Catalog rules shared by products, variants and the catalog module.
 */

/** 409 unless `code` is free in the business, or already belongs to this product/variant. */
export async function assertBarcodeFree(
  tx: Prisma.TransactionClient,
  args: { businessId: string; code: string; productId?: string; variantId?: string | null },
) {
  const taken = await tx.productBarcode.findUnique({
    where: { businessId_code: { businessId: args.businessId, code: args.code } },
    select: { productId: true, variantId: true },
  });
  if (!taken) return;
  if (args.productId && taken.productId === args.productId && (taken.variantId ?? null) === (args.variantId ?? null)) {
    return;
  }
  throw conflict("This barcode is already used by another product");
}

/**
 * Keeps the primary barcode of a product (variantId null) or variant in
 * `product_barcodes`, which is what scanning reads. The legacy `barcode`
 * column on products/variants is kept in step by the caller.
 */
export async function setPrimaryBarcode(
  tx: Prisma.TransactionClient,
  args: { businessId: string; productId: string; variantId: string | null; code: string | null },
) {
  await tx.productBarcode.deleteMany({
    where: { businessId: args.businessId, productId: args.productId, variantId: args.variantId, isPrimary: true },
  });
  if (!args.code) return;
  await assertBarcodeFree(tx, { ...args, code: args.code });
  await tx.productBarcode.upsert({
    where: { businessId_code: { businessId: args.businessId, code: args.code } },
    create: {
      businessId: args.businessId,
      productId: args.productId,
      variantId: args.variantId,
      code: args.code,
      isPrimary: true,
    },
    update: { isPrimary: true },
  });
}

export async function productStockOnHand(tx: Prisma.TransactionClient, businessId: string, productId: string) {
  const sum = await tx.stockLevel.aggregate({ where: { businessId, productId }, _sum: { quantity: true } });
  return sum._sum.quantity ?? new Prisma.Decimal(0);
}

export type ProductShape = {
  trackStock: boolean;
  isBundle: boolean;
  hasVariants: boolean;
  trackingMethod: TrackingMethod;
};

/**
 * Rules between the stock flags:
 *  - a bundle holds no stock of its own, has no variants and no tracking;
 *  - batch/serial tracking needs `trackStock`.
 */
export function assertProductShape(shape: ProductShape) {
  if (shape.isBundle && (shape.trackStock || shape.hasVariants || shape.trackingMethod !== "NONE")) {
    throw badRequest("A bundle holds no stock itself: set trackStock false, no variants and no tracking");
  }
  if (!shape.trackStock && shape.trackingMethod !== "NONE") {
    throw badRequest("Batch or serial tracking needs trackStock");
  }
}

/** Tracking, bundle and stock flags can only change while the product has no stock anywhere. */
export async function assertStockFlagsChangeAllowed(
  tx: Prisma.TransactionClient,
  businessId: string,
  before: ProductShape & { id: string },
  after: ProductShape,
) {
  const changed =
    before.trackingMethod !== after.trackingMethod ||
    before.isBundle !== after.isBundle ||
    before.trackStock !== after.trackStock;
  if (!changed) return;
  const onHand = await productStockOnHand(tx, businessId, before.id);
  if (!onHand.isZero()) {
    throw conflict("Stock tracking can only change while the product has no stock. Move or adjust it to zero first.");
  }
}

export async function assertBrandInBusiness(tx: Prisma.TransactionClient, businessId: string, brandId: string) {
  const brand = await tx.brand.findFirst({ where: { id: brandId, businessId }, select: { id: true } });
  if (!brand) throw notFound("Brand not found");
}

/**
 * Variant attributes are free-form `{ name: value }`. When the business has
 * defined an attribute with that name (Size, Color, ...), the value must be
 * one of the attribute's values, so "M" and "Medium" do not both appear.
 */
export async function assertVariantAttributes(
  tx: Prisma.TransactionClient,
  businessId: string,
  attributes: Record<string, unknown> | undefined,
) {
  if (!attributes || Object.keys(attributes).length === 0) return;
  const defined = await tx.productAttribute.findMany({
    where: { businessId, name: { in: Object.keys(attributes) } },
    include: { values: { select: { value: true } } },
  });
  for (const attribute of defined) {
    const value = attributes[attribute.name];
    if (typeof value !== "string" || !attribute.values.some((allowed) => allowed.value === value)) {
      throw badRequest(`${attribute.name} must be one of: ${attribute.values.map((v) => v.value).join(", ")}`);
    }
  }
}
