import { Prisma } from "@daljir/database";
import { prisma } from "../../../lib/prisma.js";

export const HISTORY_DAYS = 56;

export type DemandRow = { productId: string; warehouseId: string; day: string; units: number };

/**
 * Units sold per product, warehouse and business day (net of returns) over
 * the last `days` full days, in the business's time zone.
 */
export async function dailyUnits(args: {
  businessId: string;
  timeZone: string;
  days?: number;
  warehouseIds?: string[];
  productIds?: string[];
}): Promise<{ rows: DemandRow[]; firstDay: string; days: number }> {
  const days = args.days ?? HISTORY_DAYS;
  const tz = args.timeZone;
  const [bounds] = await prisma.$queryRaw<Array<{ first_day: Date; start_at: Date; end_at: Date }>>`
    SELECT ((now() AT TIME ZONE ${tz})::date - ${days}::int) AS first_day,
      (((now() AT TIME ZONE ${tz})::date - ${days}::int)::timestamp AT TIME ZONE ${tz}) AT TIME ZONE 'UTC' AS start_at,
      (((now() AT TIME ZONE ${tz})::date)::timestamp AT TIME ZONE ${tz}) AT TIME ZONE 'UTC' AS end_at`;
  const { first_day: firstDay, start_at: start, end_at: end } = bounds!;
  const warehouseFilter = args.warehouseIds
    ? Prisma.sql`AND x.warehouse_id = ANY(${args.warehouseIds}::uuid[])`
    : Prisma.empty;
  const productFilter = args.productIds ? Prisma.sql`AND x.product_id = ANY(${args.productIds}::uuid[])` : Prisma.empty;
  const rows = await prisma.$queryRaw<
    Array<{ product_id: string; warehouse_id: string; day: Date; units: Prisma.Decimal }>
  >`
    SELECT x.product_id, x.warehouse_id, x.day, SUM(x.units) AS units FROM (
      SELECT si."product_id" AS product_id, s."warehouse_id" AS warehouse_id,
        ((s."sold_at") AT TIME ZONE 'UTC' AT TIME ZONE ${tz})::date AS day, si."quantity" AS units
      FROM "sale_items" si JOIN "sales" s ON s."id" = si."sale_id"
      WHERE si."tenant_id" = ${args.businessId}::uuid AND s."status" = 'COMPLETED'
        AND s."sold_at" >= ${start} AND s."sold_at" < ${end}
      UNION ALL
      SELECT si."product_id", s."warehouse_id",
        ((r."returned_at") AT TIME ZONE 'UTC' AT TIME ZONE ${tz})::date, -ri."quantity"
      FROM "sales_return_items" ri
      JOIN "sales_returns" r ON r."id" = ri."return_id"
      JOIN "sale_items" si ON si."id" = ri."sale_item_id"
      JOIN "sales" s ON s."id" = r."sale_id"
      WHERE ri."tenant_id" = ${args.businessId}::uuid AND r."status" = 'COMPLETED'
        AND r."returned_at" >= ${start} AND r."returned_at" < ${end}
    ) x
    WHERE TRUE ${warehouseFilter} ${productFilter}
    GROUP BY x.product_id, x.warehouse_id, x.day`;
  return {
    rows: rows.map((row) => ({
      productId: row.product_id,
      warehouseId: row.warehouse_id,
      day: row.day.toISOString().slice(0, 10),
      units: Number(row.units),
    })),
    firstDay: firstDay.toISOString().slice(0, 10),
    days,
  };
}

/** Builds a zero-filled daily series from rows, oldest first. */
export function toSeries(rows: DemandRow[], firstDay: string, days: number) {
  const start = Date.parse(`${firstDay}T00:00:00Z`);
  const series = Array.from({ length: days }, () => 0);
  for (const row of rows) {
    const index = Math.round((Date.parse(`${row.day}T00:00:00Z`) - start) / 86_400_000);
    if (index >= 0 && index < days) series[index] = (series[index] ?? 0) + row.units;
  }
  return series.map((value) => Math.max(0, value));
}

/** Monday = 0 … Sunday = 6, for a YYYY-MM-DD day. */
export function weekdayOf(day: string) {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** Quantity still to arrive on sent purchase orders, per product and warehouse. */
export async function onOrder(businessId: string, warehouseIds?: string[]) {
  const rows = await prisma.$queryRaw<Array<{ product_id: string; warehouse_id: string; quantity: Prisma.Decimal }>>`
    SELECT oi."product_id", o."warehouse_id",
      SUM(oi."quantity") - COALESCE((
        SELECT SUM(pi."quantity") FROM "goods_receipt_items" pi
        JOIN "goods_receipts" g ON g."id" = pi."purchase_id"
        WHERE g."purchase_order_id" = o."id" AND pi."product_id" = oi."product_id" AND g."status" <> 'CANCELLED'
      ), 0) AS quantity
    FROM "purchase_order_items" oi JOIN "purchase_orders" o ON o."id" = oi."order_id"
    WHERE oi."tenant_id" = ${businessId}::uuid AND o."status" IN ('SENT', 'PARTIALLY_RECEIVED')
      ${warehouseIds ? Prisma.sql`AND o."warehouse_id" = ANY(${warehouseIds}::uuid[])` : Prisma.empty}
    GROUP BY oi."product_id", o."warehouse_id", o."id"`;
  const map = new Map<string, number>();
  for (const row of rows) {
    const key = `${row.product_id}:${row.warehouse_id}`;
    map.set(key, (map.get(key) ?? 0) + Math.max(0, Number(row.quantity)));
  }
  return map;
}

/** The supplier and unit cost of each product's most recent receipt. */
export async function lastPurchases(businessId: string, productIds: string[]) {
  if (productIds.length === 0) return new Map<string, { supplierId: string; supplierName: string; unitCost: string }>();
  const rows = await prisma.$queryRaw<
    Array<{ product_id: string; supplier_id: string; supplier_name: string; unit_cost: Prisma.Decimal }>
  >`
    SELECT DISTINCT ON (pi."product_id") pi."product_id", g."supplier_id", sp."name" AS supplier_name, pi."unit_cost"
    FROM "goods_receipt_items" pi
    JOIN "goods_receipts" g ON g."id" = pi."purchase_id"
    JOIN "suppliers" sp ON sp."id" = g."supplier_id"
    WHERE pi."tenant_id" = ${businessId}::uuid AND pi."product_id" = ANY(${productIds}::uuid[]) AND g."status" <> 'CANCELLED'
    ORDER BY pi."product_id", g."received_at" DESC`;
  return new Map(
    rows.map((row) => [
      row.product_id,
      { supplierId: row.supplier_id, supplierName: row.supplier_name, unitCost: row.unit_cost.toFixed(2) },
    ]),
  );
}
