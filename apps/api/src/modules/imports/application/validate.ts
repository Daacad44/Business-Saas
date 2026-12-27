import { Prisma } from "@daljir/database";
import type { PermissionKey } from "@daljir/types";
import { prisma } from "../../../lib/prisma.js";
import { LIMITED_RESOURCES } from "../../subscriptions/domain/subscription-policy.js";
import { coerceCell, type Coerced } from "../domain/coerce.js";
import { DEFINITIONS } from "../domain/definitions.js";
import type { ImportEntity, ImportIssue, RawRow } from "../domain/types.js";

export type Viewer = {
  businessId: string;
  permissions: ReadonlySet<PermissionKey>;
  /** Warehouses the member may use; undefined means all. */
  warehouseIds: string[] | undefined;
};

type Values = Record<string, Coerced>;
export type CheckedRow = { row: number; values: Values; ok: boolean };

export type Checked = {
  rows: CheckedRow[];
  errors: ImportIssue[];
  warnings: ImportIssue[];
  /** What a commit will create, worked out while checking. */
  plan: Record<string, unknown>;
};

const lower = (value: string) => value.trim().toLowerCase();
const text = (value: Coerced | undefined) => (typeof value === "string" ? value : null);
const dec = (value: Coerced | undefined) => (value instanceof Prisma.Decimal ? value : null);

/** Types every cell and finds rows that repeat a unique value. */
function checkCells(entity: ImportEntity, raw: RawRow[]) {
  const definition = DEFINITIONS[entity];
  const errors: ImportIssue[] = [];
  const rows: CheckedRow[] = raw.map(({ row, cells }) => {
    const values: Values = {};
    for (const column of definition.columns) values[column.key] = coerceCell(column, cells[column.key], row, errors);
    return { row, values, ok: true };
  });
  for (const key of definition.uniqueKeys) {
    const seen = new Map<string, number>();
    for (const item of rows) {
      const value = text(item.values[key]);
      if (!value) continue;
      const first = seen.get(lower(value));
      if (first !== undefined) {
        errors.push({ row: item.row, column: key, code: "duplicateInFile", params: { value, firstRow: first } });
      } else {
        seen.set(lower(value), item.row);
      }
    }
  }
  return { rows, errors };
}

/** Warehouse codes the member may stock, by lower-cased code. */
async function warehouseLookup(viewer: Viewer) {
  const warehouses = await prisma.warehouse.findMany({
    where: { businessId: viewer.businessId, ...(viewer.warehouseIds ? { id: { in: viewer.warehouseIds } } : {}) },
    select: { id: true, code: true },
  });
  return {
    byCode: new Map(warehouses.map((row) => [lower(row.code), row.id])),
    only: warehouses.length === 1 ? warehouses[0]!.id : null,
  };
}

async function checkProducts(viewer: Viewer, rows: CheckedRow[], errors: ImportIssue[], warnings: ImportIssue[]) {
  const { businessId } = viewer;
  const skus = rows.map((item) => text(item.values.sku)).filter((value): value is string => Boolean(value));
  const barcodes = rows.map((item) => text(item.values.barcode)).filter((value): value is string => Boolean(value));
  const [skuTaken, barcodeTaken, barcodeTable, categories, brands, units, warehouses, subscription, productCount] =
    await Promise.all([
      prisma.product.findMany({ where: { businessId, sku: { in: skus } }, select: { sku: true } }),
      prisma.product.findMany({ where: { businessId, barcode: { in: barcodes } }, select: { barcode: true } }),
      prisma.productBarcode.findMany({ where: { businessId, code: { in: barcodes } }, select: { code: true } }),
      prisma.category.findMany({ where: { businessId }, select: { id: true, name: true } }),
      prisma.brand.findMany({ where: { businessId }, select: { id: true, name: true } }),
      prisma.unit.findMany({ where: { businessId }, select: { id: true, name: true, symbol: true } }),
      warehouseLookup(viewer),
      prisma.subscription.findFirst({ where: { businessId, endedAt: null }, include: { plan: true } }),
      prisma.product.count({ where: { businessId } }),
    ]);
  const takenSkus = new Set(skuTaken.map((row) => row.sku));
  const takenBarcodes = new Set([...barcodeTaken.map((row) => row.barcode!), ...barcodeTable.map((row) => row.code)]);
  const categoryId = new Map(categories.map((row) => [lower(row.name), row.id]));
  const brandId = new Map(brands.map((row) => [lower(row.name), row.id]));
  const unitId = new Map<string, string>();
  for (const unit of units) {
    unitId.set(lower(unit.symbol), unit.id);
    if (!unitId.has(lower(unit.name))) unitId.set(lower(unit.name), unit.id);
  }
  const newCategories = new Map<string, string>();
  const newBrands = new Map<string, string>();
  const canAdjust = viewer.permissions.has("inventory.adjust");

  for (const item of rows) {
    const values = item.values;
    const issue = (column: string, code: ImportIssue["code"], params?: ImportIssue["params"]) =>
      errors.push({ row: item.row, column, code, params });
    const sku = text(values.sku);
    if (sku && takenSkus.has(sku)) issue("sku", "exists", { value: sku });
    const barcode = text(values.barcode);
    if (barcode && takenBarcodes.has(barcode)) issue("barcode", "exists", { value: barcode });

    const category = text(values.category);
    if (category && !categoryId.has(lower(category))) {
      if (!newCategories.has(lower(category))) {
        newCategories.set(lower(category), category);
        warnings.push({ row: item.row, column: "category", code: "willCreate", params: { value: category } });
      }
    }
    const brand = text(values.brand);
    if (brand && !brandId.has(lower(brand))) {
      if (!newBrands.has(lower(brand))) {
        newBrands.set(lower(brand), brand);
        warnings.push({ row: item.row, column: "brand", code: "willCreate", params: { value: brand } });
      }
    }
    const unit = text(values.unit);
    if (unit && !unitId.has(lower(unit))) issue("unit", "notFound", { value: unit });

    const trackStock = values.trackStock === null ? true : values.trackStock === true;
    values.trackStock = trackStock;
    const tracking = text(values.trackingMethod) ?? "NONE";
    values.trackingMethod = tracking;
    if (!trackStock && tracking !== "NONE") issue("trackingMethod", "notTracked");

    const opening = dec(values.openingQuantity);
    if (opening && opening.gt(0)) {
      if (!canAdjust) issue("openingQuantity", "noPermission");
      else if (!trackStock) issue("openingQuantity", "notTracked");
      else if (tracking !== "NONE") issue("openingQuantity", "trackingNeedsAdjustment");
      const code = text(values.warehouse);
      if (code) {
        const id = warehouses.byCode.get(lower(code));
        if (!id) issue("warehouse", "notFound", { value: code });
        else values.warehouseId = id;
      } else if (warehouses.only) {
        values.warehouseId = warehouses.only;
      } else {
        issue("warehouse", "warehouseRequired");
      }
    } else if (text(values.warehouse) && !warehouses.byCode.has(lower(text(values.warehouse)!))) {
      issue("warehouse", "notFound", { value: text(values.warehouse)! });
    }
  }

  const limit = subscription?.plan[LIMITED_RESOURCES.products] ?? null;
  if (limit !== null && productCount + rows.length > limit) {
    errors.push({
      row: 0,
      column: null,
      code: "planLimit",
      params: { limit, existing: productCount, adding: rows.length },
    });
  }
  return {
    categoryId: Object.fromEntries(categoryId),
    brandId: Object.fromEntries(brandId),
    unitId: Object.fromEntries(unitId),
    newCategories: [...newCategories.values()],
    newBrands: [...newBrands.values()],
  };
}

async function checkOpeningStock(viewer: Viewer, rows: CheckedRow[], errors: ImportIssue[]) {
  const skus = rows.map((item) => text(item.values.sku)).filter((value): value is string => Boolean(value));
  const [products, warehouses] = await Promise.all([
    prisma.product.findMany({
      where: { businessId: viewer.businessId, sku: { in: skus } },
      select: {
        id: true,
        sku: true,
        trackStock: true,
        trackingMethod: true,
        isBundle: true,
        hasVariants: true,
        costPrice: true,
      },
    }),
    warehouseLookup(viewer),
  ]);
  const bySku = new Map(products.map((row) => [row.sku, row]));
  const seen = new Map<string, number>();
  for (const item of rows) {
    const values = item.values;
    const issue = (column: string, code: ImportIssue["code"], params?: ImportIssue["params"]) =>
      errors.push({ row: item.row, column, code, params });
    const sku = text(values.sku);
    const product = sku ? bySku.get(sku) : undefined;
    if (sku && !product) issue("sku", "notFound", { value: sku });
    if (product) {
      if (!product.trackStock || product.isBundle) issue("sku", "notTracked", { value: product.sku });
      else if (product.trackingMethod !== "NONE" || product.hasVariants)
        issue("sku", "trackingNeedsAdjustment", { value: product.sku });
      values.productId = product.id;
      if (!values.unitCost) values.unitCost = product.costPrice;
    }
    const code = text(values.warehouse);
    if (code) {
      const id = warehouses.byCode.get(lower(code));
      if (!id) issue("warehouse", "notFound", { value: code });
      else values.warehouseId = id;
    }
    if (sku && code) {
      const key = `${sku}\n${lower(code)}`;
      const first = seen.get(key);
      if (first !== undefined) issue("sku", "duplicateInFile", { value: `${sku} / ${code}`, firstRow: first });
      else seen.set(key, item.row);
    }
  }
  return {};
}

async function checkCustomers(viewer: Viewer, rows: CheckedRow[], errors: ImportIssue[]) {
  const phones = rows.map((item) => text(item.values.phone)).filter((value): value is string => Boolean(value));
  const [taken, groups] = await Promise.all([
    phones.length
      ? prisma.$queryRaw<Array<{ phone: string }>>`
          SELECT regexp_replace("phone", '[\\s().-]', '', 'g') AS phone FROM "customers"
          WHERE "tenant_id" = ${viewer.businessId}::uuid AND "phone" IS NOT NULL
            AND regexp_replace("phone", '[\\s().-]', '', 'g') = ANY(${phones}::text[])`
      : Promise.resolve([]),
    prisma.customerGroup.findMany({
      where: { businessId: viewer.businessId, status: "ACTIVE" },
      select: { id: true, name: true },
    }),
  ]);
  const takenPhones = new Set(taken.map((row) => row.phone));
  const groupId = new Map(groups.map((row) => [lower(row.name), row.id]));
  for (const item of rows) {
    const phone = text(item.values.phone);
    if (phone && takenPhones.has(phone))
      errors.push({ row: item.row, column: "phone", code: "exists", params: { value: phone } });
    const group = text(item.values.group);
    if (group) {
      const id = groupId.get(lower(group));
      if (!id) errors.push({ row: item.row, column: "group", code: "notFound", params: { value: group } });
      else item.values.groupId = id;
    }
  }
  return {};
}

async function checkSuppliers(viewer: Viewer, rows: CheckedRow[], errors: ImportIssue[]) {
  const names = rows.map((item) => text(item.values.name)).filter((value): value is string => Boolean(value));
  const taken = await prisma.supplier.findMany({
    where: { businessId: viewer.businessId, name: { in: names, mode: "insensitive" } },
    select: { name: true },
  });
  const takenNames = new Set(taken.map((row) => lower(row.name)));
  for (const item of rows) {
    const name = text(item.values.name);
    if (name && takenNames.has(lower(name)))
      errors.push({ row: item.row, column: "name", code: "exists", params: { value: name } });
  }
  return {};
}

async function checkCategories(viewer: Viewer, rows: CheckedRow[], errors: ImportIssue[]) {
  const existing = await prisma.category.findMany({
    where: { businessId: viewer.businessId },
    select: { id: true, name: true },
  });
  const byName = new Map(existing.map((row) => [lower(row.name), row.id]));
  const inFile = new Set(
    rows
      .map((item) => text(item.values.name))
      .filter(Boolean)
      .map((value) => lower(value!)),
  );
  for (const item of rows) {
    const name = text(item.values.name);
    if (name && byName.has(lower(name)))
      errors.push({ row: item.row, column: "name", code: "exists", params: { value: name } });
    const parent = text(item.values.parent);
    if (parent && (lower(parent) === lower(name ?? "") || (!byName.has(lower(parent)) && !inFile.has(lower(parent))))) {
      errors.push({ row: item.row, column: "parent", code: "notFound", params: { value: parent } });
    }
  }
  return { categoryId: Object.fromEntries(byName) };
}

/** Every check for one file, against the business's data as it is now. Nothing is written. */
export async function checkImport(
  entity: ImportEntity,
  viewer: Viewer,
  raw: RawRow[],
  fileIssues: ImportIssue[] = [],
): Promise<Checked> {
  const { rows, errors } = checkCells(entity, raw);
  errors.unshift(...fileIssues);
  const warnings: ImportIssue[] = [];
  let plan: Record<string, unknown> = {};
  if (rows.length) {
    if (entity === "products") plan = await checkProducts(viewer, rows, errors, warnings);
    if (entity === "openingStock") plan = await checkOpeningStock(viewer, rows, errors);
    if (entity === "customers") plan = await checkCustomers(viewer, rows, errors);
    if (entity === "suppliers") plan = await checkSuppliers(viewer, rows, errors);
    if (entity === "categories") plan = await checkCategories(viewer, rows, errors);
  }
  const badRows = new Set(errors.map((issue) => issue.row));
  for (const item of rows) item.ok = !badRows.has(item.row);
  errors.sort((a, b) => a.row - b.row);
  return { rows, errors, warnings, plan };
}
