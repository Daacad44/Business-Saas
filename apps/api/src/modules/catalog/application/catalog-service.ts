import type {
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
import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { writeAudit } from "../../../lib/audit.js";
import { badRequest, conflict, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { assertBarcodeFree } from "../../inventory/catalog-rules.js";
import { bundleProblem, MAX_BARCODES_PER_PRODUCT, MAX_IMAGES_PER_PRODUCT } from "../domain/catalog-policy.js";
import * as repo from "../infrastructure/catalog-repository.js";

export type Actor = { businessId: string; userId: string; ipAddress?: string | null };

function audit(
  tx: Prisma.TransactionClient,
  actor: Actor,
  action: string,
  entityType: string,
  entityId: string,
  metadata?: Prisma.InputJsonValue,
) {
  return writeAudit(
    {
      businessId: actor.businessId,
      userId: actor.userId,
      action,
      entityType,
      entityId,
      metadata,
      ipAddress: actor.ipAddress ?? undefined,
    },
    tx,
  );
}

// ---------------------------------------------------------------- brands

export function listBrands(businessId: string, status?: "ACTIVE" | "ARCHIVED") {
  return repo.listBrands(prisma, businessId, status);
}

export function createBrand(actor: Actor, input: z.infer<typeof createBrandSchema>) {
  return prisma.$transaction(async (tx) => {
    const taken = await tx.brand.findFirst({ where: { businessId: actor.businessId, name: input.name } });
    if (taken) throw conflict("A brand with this name already exists");
    const brand = await tx.brand.create({
      data: { businessId: actor.businessId, name: input.name, description: input.description ?? null },
    });
    await audit(tx, actor, "brand.create", "Brand", brand.id);
    return brand;
  });
}

export function updateBrand(actor: Actor, id: string, input: z.infer<typeof updateBrandSchema>) {
  return prisma.$transaction(async (tx) => {
    const brand = await repo.findBrandOr404(tx, actor.businessId, id);
    if (input.name && input.name !== brand.name) {
      const taken = await tx.brand.findFirst({ where: { businessId: actor.businessId, name: input.name } });
      if (taken) throw conflict("A brand with this name already exists");
    }
    const updated = await tx.brand.update({ where: { id: brand.id }, data: input });
    await audit(tx, actor, "brand.update", "Brand", brand.id);
    return updated;
  });
}

// ------------------------------------------------------------ attributes

export function listAttributes(businessId: string) {
  return repo.listAttributes(prisma, businessId);
}

export function createAttribute(actor: Actor, input: z.infer<typeof createProductAttributeSchema>) {
  const values = [...new Set(input.values)];
  return prisma.$transaction(async (tx) => {
    const taken = await tx.productAttribute.findFirst({ where: { businessId: actor.businessId, name: input.name } });
    if (taken) throw conflict("An attribute with this name already exists");
    const attribute = await tx.productAttribute.create({
      data: {
        businessId: actor.businessId,
        name: input.name,
        sortOrder: input.sortOrder,
        values: {
          create: values.map((value, index) => ({ businessId: actor.businessId, value, sortOrder: index })),
        },
      },
    });
    await audit(tx, actor, "product-attribute.create", "ProductAttribute", attribute.id);
    return repo.findAttributeOr404(tx, actor.businessId, attribute.id);
  });
}

export function updateAttribute(actor: Actor, id: string, input: z.infer<typeof updateProductAttributeSchema>) {
  return prisma.$transaction(async (tx) => {
    const attribute = await repo.findAttributeOr404(tx, actor.businessId, id);
    if (input.name && input.name !== attribute.name) {
      const taken = await tx.productAttribute.findFirst({ where: { businessId: actor.businessId, name: input.name } });
      if (taken) throw conflict("An attribute with this name already exists");
    }
    await tx.productAttribute.update({ where: { id: attribute.id }, data: input });
    await audit(tx, actor, "product-attribute.update", "ProductAttribute", attribute.id);
    return repo.findAttributeOr404(tx, actor.businessId, attribute.id);
  });
}

export function deleteAttribute(actor: Actor, id: string) {
  return prisma.$transaction(async (tx) => {
    const attribute = await repo.findAttributeOr404(tx, actor.businessId, id);
    await tx.productAttribute.delete({ where: { id: attribute.id } });
    await audit(tx, actor, "product-attribute.delete", "ProductAttribute", attribute.id, { name: attribute.name });
    return { id: attribute.id };
  });
}

export function addAttributeValue(actor: Actor, attributeId: string, input: z.infer<typeof addAttributeValueSchema>) {
  return prisma.$transaction(async (tx) => {
    const attribute = await repo.findAttributeOr404(tx, actor.businessId, attributeId);
    if (attribute.values.some((row) => row.value === input.value)) {
      throw conflict("This value already exists");
    }
    await tx.productAttributeValue.create({
      data: { businessId: actor.businessId, attributeId: attribute.id, value: input.value, sortOrder: input.sortOrder },
    });
    await audit(tx, actor, "product-attribute.value.add", "ProductAttribute", attribute.id, { value: input.value });
    return repo.findAttributeOr404(tx, actor.businessId, attribute.id);
  });
}

export function removeAttributeValue(actor: Actor, attributeId: string, valueId: string) {
  return prisma.$transaction(async (tx) => {
    const attribute = await repo.findAttributeOr404(tx, actor.businessId, attributeId);
    const value = attribute.values.find((row) => row.id === valueId);
    if (!value) throw notFound("Attribute value not found");
    await tx.productAttributeValue.delete({ where: { id: value.id } });
    await audit(tx, actor, "product-attribute.value.remove", "ProductAttribute", attribute.id, { value: value.value });
    return repo.findAttributeOr404(tx, actor.businessId, attribute.id);
  });
}

// -------------------------------------------------------------- barcodes

/** What a scanned code means: the product, the variant, and the pack size if it is a pack barcode. */
export async function lookupBarcode(businessId: string, code: string) {
  const barcode = await repo.findBarcode(prisma, businessId, code.trim());
  if (!barcode || barcode.product.status !== "ACTIVE" || barcode.variant?.status === "ARCHIVED") {
    throw notFound("No active product has this barcode");
  }
  return barcode;
}

export async function listBarcodes(businessId: string, productId: string) {
  await repo.findProductOr404(prisma, businessId, productId);
  return repo.listProductBarcodes(prisma, businessId, productId);
}

export function addBarcode(actor: Actor, productId: string, input: z.infer<typeof createProductBarcodeSchema>) {
  return prisma.$transaction(async (tx) => {
    const product = await repo.findProductOr404(tx, actor.businessId, productId);
    const variantId = input.variantId ?? null;
    if (variantId) await repo.assertVariantOfProduct(tx, actor.businessId, product.id, variantId);
    if (input.productUnitId) {
      const unit = await tx.productUnit.findFirst({
        where: { id: input.productUnitId, productId: product.id, businessId: actor.businessId },
      });
      if (!unit) throw notFound("Pack unit not found");
    }
    const count = await tx.productBarcode.count({ where: { businessId: actor.businessId, productId: product.id } });
    if (count >= MAX_BARCODES_PER_PRODUCT) throw conflict("This product already has the maximum number of barcodes");
    await assertBarcodeFree(tx, { businessId: actor.businessId, code: input.code });

    // The first plain code of a product or variant becomes its primary code,
    // which is also what the product/variant `barcode` field shows.
    const hasPrimary = await tx.productBarcode.findFirst({
      where: { businessId: actor.businessId, productId: product.id, variantId, isPrimary: true },
    });
    const isPrimary = !hasPrimary && !input.productUnitId;
    const barcode = await tx.productBarcode.create({
      data: {
        businessId: actor.businessId,
        productId: product.id,
        variantId,
        productUnitId: input.productUnitId ?? null,
        code: input.code,
        isPrimary,
      },
    });
    if (isPrimary) {
      if (variantId) await tx.productVariant.update({ where: { id: variantId }, data: { barcode: input.code } });
      else await tx.product.update({ where: { id: product.id }, data: { barcode: input.code } });
    }
    await audit(tx, actor, "product-barcode.add", "Product", product.id, { code: input.code });
    return barcode;
  });
}

export function removeBarcode(actor: Actor, productId: string, barcodeId: string) {
  return prisma.$transaction(async (tx) => {
    const product = await repo.findProductOr404(tx, actor.businessId, productId);
    const barcode = await tx.productBarcode.findFirst({
      where: { id: barcodeId, productId: product.id, businessId: actor.businessId },
    });
    if (!barcode) throw notFound("Barcode not found");
    await tx.productBarcode.delete({ where: { id: barcode.id } });
    if (barcode.isPrimary) {
      if (barcode.variantId)
        await tx.productVariant.update({ where: { id: barcode.variantId }, data: { barcode: null } });
      else await tx.product.update({ where: { id: product.id }, data: { barcode: null } });
    }
    await audit(tx, actor, "product-barcode.remove", "Product", product.id, { code: barcode.code });
    return { id: barcode.id };
  });
}

// ---------------------------------------------------------------- images

export async function listImages(businessId: string, productId: string) {
  await repo.findProductOr404(prisma, businessId, productId);
  return repo.listProductImages(prisma, businessId, productId);
}

export function addImage(actor: Actor, productId: string, input: z.infer<typeof createProductImageSchema>) {
  return prisma.$transaction(async (tx) => {
    const product = await repo.findProductOr404(tx, actor.businessId, productId);
    if (input.variantId) await repo.assertVariantOfProduct(tx, actor.businessId, product.id, input.variantId);
    const count = await tx.productImage.count({ where: { businessId: actor.businessId, productId: product.id } });
    if (count >= MAX_IMAGES_PER_PRODUCT) throw conflict(`A product can have at most ${MAX_IMAGES_PER_PRODUCT} images`);
    const isPrimary = input.isPrimary || count === 0;
    if (isPrimary) {
      await tx.productImage.updateMany({
        where: { businessId: actor.businessId, productId: product.id },
        data: { isPrimary: false },
      });
    }
    const image = await tx.productImage.create({
      data: {
        businessId: actor.businessId,
        productId: product.id,
        variantId: input.variantId ?? null,
        url: input.url,
        altText: input.altText ?? null,
        sortOrder: input.sortOrder,
        isPrimary,
      },
    });
    await audit(tx, actor, "product-image.add", "Product", product.id);
    return image;
  });
}

export function removeImage(actor: Actor, productId: string, imageId: string) {
  return prisma.$transaction(async (tx) => {
    const product = await repo.findProductOr404(tx, actor.businessId, productId);
    const image = await tx.productImage.findFirst({
      where: { id: imageId, productId: product.id, businessId: actor.businessId },
    });
    if (!image) throw notFound("Image not found");
    await tx.productImage.delete({ where: { id: image.id } });
    if (image.isPrimary) {
      const next = await tx.productImage.findFirst({
        where: { businessId: actor.businessId, productId: product.id },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      });
      if (next) await tx.productImage.update({ where: { id: next.id }, data: { isPrimary: true } });
    }
    await audit(tx, actor, "product-image.remove", "Product", product.id);
    return { id: image.id };
  });
}

// ------------------------------------------------------------ pack units

export async function listUnits(businessId: string, productId: string) {
  await repo.findProductOr404(prisma, businessId, productId);
  return repo.listProductUnits(prisma, businessId, productId);
}

export function addUnit(actor: Actor, productId: string, input: z.infer<typeof createProductUnitSchema>) {
  return prisma.$transaction(async (tx) => {
    const product = await repo.findProductOr404(tx, actor.businessId, productId);
    const unit = await tx.unit.findFirst({ where: { id: input.unitId, businessId: actor.businessId } });
    if (!unit) throw notFound("Unit not found");
    if (unit.id === product.unitId) throw badRequest("This is already the product's base unit");
    const exists = await tx.productUnit.findFirst({ where: { productId: product.id, unitId: unit.id } });
    if (exists) throw conflict("This product already has that unit");
    const created = await tx.productUnit.create({
      data: {
        businessId: actor.businessId,
        productId: product.id,
        unitId: unit.id,
        conversionFactor: new Prisma.Decimal(input.conversionFactor),
        sellingPrice: input.sellingPrice != null ? new Prisma.Decimal(input.sellingPrice) : null,
      },
      include: { unit: { select: { id: true, name: true, symbol: true } } },
    });
    await audit(tx, actor, "product-unit.add", "Product", product.id, { unit: unit.symbol });
    return created;
  });
}

export function removeUnit(actor: Actor, productId: string, productUnitId: string) {
  return prisma.$transaction(async (tx) => {
    const product = await repo.findProductOr404(tx, actor.businessId, productId);
    const unit = await tx.productUnit.findFirst({
      where: { id: productUnitId, productId: product.id, businessId: actor.businessId },
    });
    if (!unit) throw notFound("Pack unit not found");
    await tx.productUnit.delete({ where: { id: unit.id } });
    await audit(tx, actor, "product-unit.remove", "Product", product.id);
    return { id: unit.id };
  });
}

// --------------------------------------------------------------- bundles

export async function getBundleItems(businessId: string, productId: string) {
  await repo.findProductOr404(prisma, businessId, productId);
  return repo.listBundleItems(prisma, businessId, productId);
}

/** Replaces the parts of a bundle. Sales already made keep the parts they issued. */
export function setBundleItems(actor: Actor, productId: string, input: z.infer<typeof setBundleItemsSchema>) {
  return prisma.$transaction(async (tx) => {
    const bundle = await repo.findProductOr404(tx, actor.businessId, productId);
    if (!bundle.isBundle) throw conflict(`${bundle.name} is not a bundle`);

    const parts = input.items.map((item) => ({
      productId: item.productId,
      variantId: item.variantId ?? null,
      quantity: item.quantity,
    }));
    const components = await repo.loadBundleComponents(tx, actor.businessId, [
      ...new Set(parts.map((p) => p.productId)),
    ]);
    const problem = bundleProblem(
      bundle.id,
      parts,
      new Map(
        components.map((component) => [
          component.id,
          { ...component, variantIds: component.variants.map((variant) => variant.id) },
        ]),
      ),
    );
    if (problem)
      throw problem === "Part not found" || problem === "Variant not found" ? notFound(problem) : badRequest(problem);

    await tx.productBundleItem.deleteMany({ where: { businessId: actor.businessId, bundleProductId: bundle.id } });
    if (parts.length) {
      await tx.productBundleItem.createMany({
        data: parts.map((part) => ({
          businessId: actor.businessId,
          bundleProductId: bundle.id,
          componentProductId: part.productId,
          componentVariantId: part.variantId,
          quantity: new Prisma.Decimal(part.quantity),
        })),
      });
    }
    await audit(tx, actor, "product-bundle.set", "Product", bundle.id, { parts: parts.length });
    return repo.listBundleItems(tx, actor.businessId, bundle.id);
  });
}
