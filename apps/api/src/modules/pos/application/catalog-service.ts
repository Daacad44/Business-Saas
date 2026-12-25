import type { PosCatalog, PosCatalogItem } from "@daljir/types";
import { Prisma } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { conflict, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import * as repo from "../infrastructure/pos-repository.js";
import type { PosActor } from "./session-service.js";

/** Most products a till caches for offline selling. */
export const MAX_CATALOG_ITEMS = 10_000;

/**
 * Blueprint 18.1: what a till keeps to sell while offline — the products it
 * may sell, today's prices and the settings that apply to the cashier.
 * Stock shown is only a hint; it is confirmed when the sale is synced.
 */
export async function catalogFor(actor: PosActor, terminalId: string): Promise<PosCatalog> {
  const terminal = await repo.findTerminalOr404(prisma, actor.businessId, terminalId);
  if (terminal.status !== "ACTIVE") throw conflict("This till is archived");

  const [business, settings, products, levels] = await Promise.all([
    prisma.business.findUniqueOrThrow({ where: { id: actor.businessId }, select: { currency: true } }),
    prisma.businessSettings.findUnique({
      where: { businessId: actor.businessId },
      select: { maxDiscountPercent: true },
    }),
    prisma.product.findMany({
      where: { businessId: actor.businessId, status: "ACTIVE" },
      include: {
        variants: { where: { status: "ACTIVE" }, orderBy: { name: "asc" } },
        barcodes: { where: { productUnitId: null }, select: { code: true, variantId: true } },
        category: { select: { id: true, name: true } },
        images: { orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }], take: 1, select: { url: true } },
      },
      orderBy: { name: "asc" },
      take: MAX_CATALOG_ITEMS,
    }),
    prisma.stockLevel.findMany({
      where: { businessId: actor.businessId, warehouseId: terminal.warehouseId },
      select: { productId: true, variantId: true, quantity: true, reservedQuantity: true },
    }),
  ]);

  const available = new Map(
    levels.map((level) => [
      `${level.productId}:${level.variantId ?? ""}`,
      level.quantity.minus(level.reservedQuantity),
    ]),
  );
  const items: PosCatalogItem[] = [];
  for (const product of products) {
    const stock = (variantId: string | null) =>
      product.trackStock && !product.isBundle
        ? (available.get(`${product.id}:${variantId ?? ""}`) ?? new Prisma.Decimal(0)).toFixed(3)
        : null;
    const codes = (variantId: string | null) =>
      product.barcodes.filter((barcode) => barcode.variantId === variantId).map((barcode) => barcode.code);
    const base = {
      productId: product.id,
      taxRate: product.taxRate.toFixed(2),
      trackStock: product.trackStock,
      isBundle: product.isBundle,
      trackingMethod: product.trackingMethod,
      categoryId: product.category?.id ?? null,
      categoryName: product.category?.name ?? null,
      imageUrl: product.images[0]?.url ?? null,
    };
    if (product.hasVariants && product.variants.length > 0) {
      for (const variant of product.variants) {
        items.push({
          ...base,
          variantId: variant.id,
          name: `${product.name} — ${variant.name}`,
          sku: variant.sku,
          barcodes: [...new Set([...(variant.barcode ? [variant.barcode] : []), ...codes(variant.id)])],
          unitPrice: variant.sellingPrice.toFixed(2),
          available: stock(variant.id),
        });
      }
    } else {
      items.push({
        ...base,
        variantId: null,
        name: product.name,
        sku: product.sku,
        barcodes: [...new Set([...(product.barcode ? [product.barcode] : []), ...codes(null)])],
        unitPrice: product.sellingPrice.toFixed(2),
        available: stock(null),
      });
    }
  }

  return {
    terminalId: terminal.id,
    warehouseId: terminal.warehouseId,
    currency: business.currency,
    maxDiscountPercent: settings?.maxDiscountPercent?.toFixed(2) ?? null,
    canOverrideDiscount: actor.permissions.includes("pos.discount_override"),
    generatedAt: new Date().toISOString(),
    items,
  };
}

// ---------------------------------------------------------------- receipts

export async function getReceipt(actor: PosActor, saleId: string) {
  const receipt = await prisma.receipt.findFirst({ where: { businessId: actor.businessId, saleId } });
  if (!receipt) throw notFound("This sale has no till receipt");
  return receipt;
}

/** Counts every print; a second print is a reprint and is audited. */
export function printReceipt(actor: PosActor, saleId: string) {
  return prisma.$transaction(async (tx) => {
    const receipt = await tx.receipt.findFirst({ where: { businessId: actor.businessId, saleId } });
    if (!receipt) throw notFound("This sale has no till receipt");
    const updated = await tx.receipt.update({
      where: { id: receipt.id },
      data: { printCount: { increment: 1 }, lastPrintedAt: new Date() },
    });
    if (receipt.printCount > 0) {
      await writeAudit(
        {
          businessId: actor.businessId,
          userId: actor.userId,
          action: "pos.receipt_reprint",
          entityType: "Receipt",
          entityId: receipt.id,
          metadata: { receiptNumber: receipt.receiptNumber, printCount: updated.printCount },
          ipAddress: actor.ipAddress,
        },
        tx,
      );
    }
    return updated;
  });
}

// ---------------------------------------------------------- discount limit

export async function getDiscountPolicy(actor: PosActor) {
  const settings = await prisma.businessSettings.findUnique({
    where: { businessId: actor.businessId },
    select: { maxDiscountPercent: true },
  });
  return { maxDiscountPercent: settings?.maxDiscountPercent?.toFixed(2) ?? null };
}

export function setDiscountPolicy(actor: PosActor, maxDiscountPercent: number | null) {
  return prisma.$transaction(async (tx) => {
    const value = maxDiscountPercent === null ? null : new Prisma.Decimal(maxDiscountPercent);
    await tx.businessSettings.upsert({
      where: { businessId: actor.businessId },
      update: { maxDiscountPercent: value },
      create: { businessId: actor.businessId, maxDiscountPercent: value },
    });
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "settings.discount_limit",
        entityType: "BusinessSettings",
        entityId: actor.businessId,
        metadata: { maxDiscountPercent: value?.toFixed(2) ?? null },
        ipAddress: actor.ipAddress,
      },
      tx,
    );
    return { maxDiscountPercent: value?.toFixed(2) ?? null };
  });
}
