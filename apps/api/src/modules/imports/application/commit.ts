import { emitEvent, Prisma } from "@daljir/database";
import { writeAudit } from "../../../lib/audit.js";
import { setPrimaryBarcode } from "../../inventory/catalog-rules.js";
import { applyStockMovement, lockStockLines } from "../../inventory/stock.service.js";
import { assertWithinPlan } from "../../subscriptions/index.js";
import type { ImportEntity } from "../domain/types.js";
import type { Checked, CheckedRow } from "./validate.js";

type Tx = Prisma.TransactionClient;
type Actor = { businessId: string; userId: string; ipAddress: string | null; jobId: string; fileName: string };
export type CommitResult = { created: number; stockLines?: number; categoriesCreated?: number; brandsCreated?: number };

const text = (row: CheckedRow, key: string) =>
  typeof row.values[key] === "string" ? (row.values[key] as string) : null;
const decimal = (row: CheckedRow, key: string) =>
  row.values[key] instanceof Prisma.Decimal ? (row.values[key] as Prisma.Decimal) : null;
const lower = (value: string) => value.trim().toLowerCase();

/** Stock in for each warehouse as one adjustment, through the stock engine, so every unit has a movement. */
async function receiveOpeningStock(
  tx: Tx,
  actor: Actor,
  lines: Array<{ productId: string; warehouseId: string; quantity: Prisma.Decimal; unitCost: Prisma.Decimal }>,
) {
  const byWarehouse = new Map<string, typeof lines>();
  for (const line of lines) byWarehouse.set(line.warehouseId, [...(byWarehouse.get(line.warehouseId) ?? []), line]);
  for (const [warehouseId, items] of byWarehouse) {
    await lockStockLines(
      tx,
      items.map((item) => ({ businessId: actor.businessId, warehouseId, productId: item.productId, variantId: null })),
    );
    const adjustment = await tx.stockAdjustment.create({
      data: {
        businessId: actor.businessId,
        warehouseId,
        reason: "OTHER",
        reference: `IMPORT-${actor.jobId.slice(0, 8).toUpperCase()}`,
        notes: `Opening stock imported from ${actor.fileName}`,
        status: "APPLIED",
        createdById: actor.userId,
      },
    });
    for (const item of items) {
      const movement = await applyStockMovement(tx, {
        businessId: actor.businessId,
        warehouseId,
        productId: item.productId,
        variantId: null,
        type: "ADJUSTMENT_IN",
        quantity: item.quantity.toString(),
        unitCost: item.unitCost.toString(),
        tracking: null,
        referenceType: "StockAdjustment",
        referenceId: adjustment.id,
        notes: "Opening stock (import)",
        createdById: actor.userId,
      });
      await tx.stockAdjustmentItem.create({
        data: {
          businessId: actor.businessId,
          adjustmentId: adjustment.id,
          productId: item.productId,
          variantId: null,
          quantityDelta: item.quantity,
          unitCost: movement.unitCost.toDecimalPlaces(2),
          movementId: movement.id,
        },
      });
    }
  }
}

async function commitProducts(tx: Tx, actor: Actor, checked: Checked): Promise<CommitResult> {
  const plan = checked.plan as {
    categoryId: Record<string, string>;
    brandId: Record<string, string>;
    unitId: Record<string, string>;
    newCategories: string[];
    newBrands: string[];
  };
  await assertWithinPlan(tx, actor.businessId, "products", checked.rows.length);
  const categoryId = new Map(Object.entries(plan.categoryId));
  const brandId = new Map(Object.entries(plan.brandId));
  for (const name of plan.newCategories) {
    const created = await tx.category.create({ data: { businessId: actor.businessId, name } });
    categoryId.set(lower(name), created.id);
  }
  for (const name of plan.newBrands) {
    const created = await tx.brand.create({ data: { businessId: actor.businessId, name } });
    brandId.set(lower(name), created.id);
  }
  const unitId = new Map(Object.entries(plan.unitId));
  const stock: Parameters<typeof receiveOpeningStock>[2] = [];
  for (const row of checked.rows) {
    const barcode = text(row, "barcode");
    const category = text(row, "category");
    const brand = text(row, "brand");
    const unit = text(row, "unit");
    const costPrice = decimal(row, "costPrice") ?? new Prisma.Decimal(0);
    const product = await tx.product.create({
      data: {
        businessId: actor.businessId,
        name: text(row, "name")!,
        sku: text(row, "sku")!,
        barcode,
        categoryId: category ? (categoryId.get(lower(category)) ?? null) : null,
        brandId: brand ? (brandId.get(lower(brand)) ?? null) : null,
        unitId: unit ? (unitId.get(lower(unit)) ?? null) : null,
        description: text(row, "description"),
        sellingPrice: decimal(row, "sellingPrice")!,
        costPrice,
        taxRate: decimal(row, "taxRate") ?? new Prisma.Decimal(0),
        trackStock: row.values.trackStock === true,
        trackingMethod: (text(row, "trackingMethod") ?? "NONE") as "NONE" | "BATCH" | "SERIAL",
        lowStockThreshold: decimal(row, "lowStockThreshold"),
      },
    });
    if (barcode)
      await setPrimaryBarcode(tx, {
        businessId: actor.businessId,
        productId: product.id,
        variantId: null,
        code: barcode,
      });
    const opening = decimal(row, "openingQuantity");
    if (opening?.gt(0)) {
      stock.push({
        productId: product.id,
        warehouseId: text(row, "warehouseId")!,
        quantity: opening,
        unitCost: costPrice,
      });
    }
  }
  if (stock.length) await receiveOpeningStock(tx, actor, stock);
  return {
    created: checked.rows.length,
    stockLines: stock.length,
    categoriesCreated: plan.newCategories.length,
    brandsCreated: plan.newBrands.length,
  };
}

async function commitOpeningStock(tx: Tx, actor: Actor, checked: Checked): Promise<CommitResult> {
  const lines = checked.rows.map((row) => ({
    productId: text(row, "productId")!,
    warehouseId: text(row, "warehouseId")!,
    quantity: decimal(row, "quantity")!,
    unitCost: decimal(row, "unitCost") ?? new Prisma.Decimal(0),
  }));
  await receiveOpeningStock(tx, actor, lines);
  return { created: lines.length, stockLines: lines.length };
}

async function commitCustomers(tx: Tx, actor: Actor, checked: Checked): Promise<CommitResult> {
  for (const row of checked.rows) {
    const customer = await tx.customer.create({
      data: {
        businessId: actor.businessId,
        type: (text(row, "type") ?? "INDIVIDUAL") as "INDIVIDUAL" | "BUSINESS",
        fullName: text(row, "fullName")!,
        phone: text(row, "phone"),
        email: text(row, "email"),
        address: text(row, "address"),
        creditLimit: decimal(row, "creditLimit") ?? new Prisma.Decimal(0),
        notes: text(row, "notes"),
        groupId: text(row, "groupId"),
      },
    });
    await emitEvent(tx, actor.businessId, "customer.created", {
      customerId: customer.id,
      fullName: customer.fullName,
      phone: customer.phone,
      email: customer.email,
      type: customer.type,
    });
  }
  return { created: checked.rows.length };
}

async function commitSuppliers(tx: Tx, actor: Actor, checked: Checked): Promise<CommitResult> {
  await tx.supplier.createMany({
    data: checked.rows.map((row) => ({
      businessId: actor.businessId,
      name: text(row, "name")!,
      phone: text(row, "phone"),
      email: text(row, "email"),
      address: text(row, "address"),
      contactPerson: text(row, "contactPerson"),
      notes: text(row, "notes"),
    })),
  });
  return { created: checked.rows.length };
}

async function commitCategories(tx: Tx, actor: Actor, checked: Checked): Promise<CommitResult> {
  const ids = new Map(Object.entries((checked.plan as { categoryId: Record<string, string> }).categoryId));
  // Parents first: keep creating rows whose parent already exists until none are left.
  let pending = [...checked.rows];
  while (pending.length) {
    const ready = pending.filter((row) => {
      const parent = text(row, "parent");
      return !parent || ids.has(lower(parent));
    });
    if (!ready.length) throw new Error("Categories refer to each other in a loop");
    for (const row of ready) {
      const parent = text(row, "parent");
      const created = await tx.category.create({
        data: {
          businessId: actor.businessId,
          name: text(row, "name")!,
          description: text(row, "description"),
          parentId: parent ? ids.get(lower(parent))! : null,
        },
      });
      ids.set(lower(created.name), created.id);
    }
    pending = pending.filter((row) => !ready.includes(row));
  }
  return { created: checked.rows.length };
}

const COMMITTERS: Record<ImportEntity, (tx: Tx, actor: Actor, checked: Checked) => Promise<CommitResult>> = {
  products: commitProducts,
  openingStock: commitOpeningStock,
  customers: commitCustomers,
  suppliers: commitSuppliers,
  categories: commitCategories,
};

/** Writes every row of a clean file in one transaction: all of it, or nothing. */
export async function commitRows(tx: Tx, entity: ImportEntity, actor: Actor, checked: Checked) {
  const result = await COMMITTERS[entity](tx, actor, checked);
  await writeAudit(
    {
      businessId: actor.businessId,
      userId: actor.userId,
      action: "import.commit",
      entityType: "ImportJob",
      entityId: actor.jobId,
      metadata: { entity, fileName: actor.fileName, ...result },
      ipAddress: actor.ipAddress,
    },
    tx,
  );
  return result;
}
