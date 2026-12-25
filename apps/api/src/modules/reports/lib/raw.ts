import { Prisma } from "@daljir/database";
import { prisma } from "../../../lib/prisma.js";
import type { GroupBy } from "./date-range.js";

/**
 * Raw SQL in this module is used ONLY where Prisma's `groupBy`/`aggregate`
 * genuinely cannot express the query:
 *   1. Time-bucketing (`date_trunc`) — Prisma has no groupBy-by-expression.
 *   2. Cross-column multiplication (e.g. quantity * unit cost) — Prisma
 *      aggregates cannot multiply two fields together.
 *
 * Every query below is a `Prisma.sql` tagged template with bound
 * parameters (`${...}`) — no user input or businessId is ever concatenated
 * into the SQL string. `groupBy` is additionally restricted to a
 * whitelisted union type at the TypeScript level before it ever reaches
 * these functions, but is still passed as a bound parameter, never
 * interpolated as raw text.
 */

/**
 * Start of the day/week/month containing `column`, on the business's own
 * calendar, returned as a UTC timestamp. Timestamps are stored as UTC without
 * a zone, hence the two conversions each way.
 */
function localBucket(column: Prisma.Sql, groupBy: GroupBy, timeZone: string) {
  return Prisma.sql`(date_trunc(${groupBy}, ${column} AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone}) AT TIME ZONE ${timeZone} AT TIME ZONE 'UTC')`;
}

/** `AND <column> = ANY(<ids>)`, or nothing when there is no branch limit. */
function inIds(column: Prisma.Sql, ids: string[] | undefined) {
  return ids ? Prisma.sql`AND ${column} = ANY(${ids}::uuid[])` : Prisma.empty;
}

type SalesBucketRow = {
  bucket: Date;
  transaction_count: bigint;
  revenue: Prisma.Decimal;
  discount: Prisma.Decimal;
  tax: Prisma.Decimal;
};

export async function salesTimeSeries(params: {
  businessId: string;
  start: Date;
  end: Date;
  groupBy: GroupBy;
  timeZone: string;
  branchIds?: string[];
  customerId?: string;
}) {
  const { businessId, start, end, groupBy, timeZone, branchIds, customerId } = params;
  const branchFilter = inIds(Prisma.sql`s."branch_id"`, branchIds);
  const customerFilter = customerId ? Prisma.sql`AND s."customer_id" = ${customerId}::uuid` : Prisma.empty;

  return prisma.$queryRaw<SalesBucketRow[]>`
    SELECT
      ${localBucket(Prisma.sql`s."sold_at"`, groupBy, timeZone)} AS bucket,
      COUNT(*)::bigint AS transaction_count,
      COALESCE(SUM(s."total_amount"), 0) AS revenue,
      COALESCE(SUM(s."discount_amount"), 0) AS discount,
      COALESCE(SUM(s."tax_amount"), 0) AS tax
    FROM "sales" s
    WHERE s."tenant_id" = ${businessId}::uuid
      AND s."status" = 'COMPLETED'
      AND s."sold_at" >= ${start}
      AND s."sold_at" < ${end}
      ${branchFilter}
      ${customerFilter}
    GROUP BY bucket
    ORDER BY bucket ASC
  `;
}

/**
 * THE definition of profit. Every profit figure (dashboard, profit report,
 * profit by product) is built from these rows, so they cannot disagree.
 *
 * One row per sold line and one negative row per returned line:
 *   revenue = what was charged, EXCLUDING tax (tax is owed to the government,
 *             it is not income) and AFTER both the line discount and the
 *             line's share of the order-level discount.
 *   cost    = quantity * cost price at the time of the sale.
 * A return counts on the day it happened, not on the day of the original sale.
 */
type ProfitScope = { businessId: string; start: Date; end: Date; branchIds?: string[] };

function profitEvents(params: ProfitScope) {
  const { businessId, start, end, branchIds } = params;
  return Prisma.sql`
    lines AS (
      SELECT
        si."id",
        si."product_id",
        s."branch_id",
        s."cashier_id",
        s."sold_at",
        si."quantity",
        si."tax_amount" AS tax,
        COALESCE(si."cost_price_snapshot", 0) AS unit_cost,
        (si."total_amount" - si."tax_amount")
          - GREATEST(s."discount_amount" - SUM(si."discount_amount") OVER sale, 0)
            * (si."total_amount" - si."tax_amount")
            / COALESCE(NULLIF(SUM(si."total_amount" - si."tax_amount") OVER sale, 0), 1) AS net
      FROM "sale_items" si
      JOIN "sales" s ON s."id" = si."sale_id" AND s."tenant_id" = si."tenant_id"
      WHERE si."tenant_id" = ${businessId}::uuid
        AND s."status" = 'COMPLETED'
        AND s."sold_at" < ${end}
        ${inIds(Prisma.sql`s."branch_id"`, branchIds)}
        AND (
          s."sold_at" >= ${start}
          OR EXISTS (
            SELECT 1 FROM "sales_returns" r
            WHERE r."tenant_id" = ${businessId}::uuid
              AND r."sale_id" = s."id"
              AND r."returned_at" >= ${start}
              AND r."returned_at" < ${end}
          )
        )
      WINDOW sale AS (PARTITION BY s."id")
    ),
    events AS (
      SELECT
        "product_id", "branch_id", "cashier_id", "sold_at" AS at, "quantity",
        net AS revenue, unit_cost * "quantity" AS cost
      FROM lines
      WHERE "sold_at" >= ${start}
      UNION ALL
      SELECT
        l."product_id",
        l."branch_id",
        l."cashier_id",
        r."returned_at",
        -ri."quantity",
        -(ri."total_amount" * l.net / COALESCE(NULLIF(l.net + l.tax, 0), 1)),
        -(l.unit_cost * ri."quantity")
      FROM "sales_return_items" ri
      JOIN "sales_returns" r ON r."id" = ri."return_id" AND r."tenant_id" = ri."tenant_id"
      JOIN lines l ON l."id" = ri."sale_item_id"
      WHERE ri."tenant_id" = ${businessId}::uuid
        AND r."status" = 'COMPLETED'
        AND r."returned_at" >= ${start}
        AND r."returned_at" < ${end}
    )
  `;
}

type ProfitBucketRow = {
  bucket: Date;
  revenue: Prisma.Decimal;
  cost: Prisma.Decimal;
};

export async function profitTimeSeries(params: ProfitScope & { groupBy: GroupBy; timeZone: string }) {
  return prisma.$queryRaw<ProfitBucketRow[]>`
    WITH ${profitEvents(params)}
    SELECT
      ${localBucket(Prisma.sql`at`, params.groupBy, params.timeZone)} AS bucket,
      COALESCE(SUM(revenue), 0) AS revenue,
      COALESCE(SUM(cost), 0) AS cost
    FROM events
    GROUP BY bucket
    ORDER BY bucket ASC
  `;
}

type PeriodTotalsRow = {
  sales_total: Prisma.Decimal;
  returns_total: Prisma.Decimal;
  gross_profit: Prisma.Decimal;
  transaction_count: bigint;
};

/** Money taken (tax included), money given back, gross profit, and number of sales over [start, end). */
export async function periodTotals(params: ProfitScope) {
  const { businessId, start, end, branchIds } = params;
  const saleBranch = inIds(Prisma.sql`s."branch_id"`, branchIds);
  const rows = await prisma.$queryRaw<PeriodTotalsRow[]>`
    WITH ${profitEvents(params)}
    SELECT
      COALESCE((
        SELECT SUM(s."total_amount") FROM "sales" s
        WHERE s."tenant_id" = ${businessId}::uuid
          AND s."status" = 'COMPLETED'
          AND s."sold_at" >= ${start}
          AND s."sold_at" < ${end}
          ${saleBranch}
      ), 0) AS sales_total,
      COALESCE((
        SELECT SUM(r."total_amount") FROM "sales_returns" r
        JOIN "sales" s ON s."id" = r."sale_id"
        WHERE r."tenant_id" = ${businessId}::uuid
          AND r."status" = 'COMPLETED'
          AND r."returned_at" >= ${start}
          AND r."returned_at" < ${end}
          ${saleBranch}
      ), 0) AS returns_total,
      COALESCE((SELECT SUM(revenue - cost) FROM events), 0) AS gross_profit,
      (
        SELECT COUNT(*) FROM "sales" s
        WHERE s."tenant_id" = ${businessId}::uuid
          AND s."status" = 'COMPLETED'
          AND s."sold_at" >= ${start}
          AND s."sold_at" < ${end}
          ${saleBranch}
      )::bigint AS transaction_count
  `;
  return rows[0]!;
}

type ProfitByProductRow = {
  product_id: string;
  product_name: string;
  quantity: Prisma.Decimal;
  revenue: Prisma.Decimal;
  cost: Prisma.Decimal;
};

export async function profitByProductRows(params: ProfitScope & { skip: number; take: number }) {
  const { businessId, skip, take } = params;
  return prisma.$queryRaw<ProfitByProductRow[]>`
    WITH ${profitEvents(params)}
    SELECT
      e."product_id" AS product_id,
      p."name" AS product_name,
      COALESCE(SUM(e."quantity"), 0) AS quantity,
      COALESCE(SUM(e.revenue), 0) AS revenue,
      COALESCE(SUM(e.cost), 0) AS cost
    FROM events e
    JOIN "products" p ON p."id" = e."product_id" AND p."tenant_id" = ${businessId}::uuid
    GROUP BY e."product_id", p."name"
    ORDER BY revenue DESC, product_id ASC
    LIMIT ${take}
    OFFSET ${skip}
  `;
}

export async function profitByProductCount(params: ProfitScope) {
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
    WITH ${profitEvents(params)}
    SELECT COUNT(DISTINCT "product_id")::bigint AS count FROM events
  `;
  return Number(rows[0]?.count ?? 0n);
}

/**
 * Deliberately NOT reimplemented here. Stock valuation used to be computed
 * independently in this file (raw SQL `SUM(quantity * costPrice)`) and
 * separately again in `inventory/stock-levels.service.ts` (a JS loop) —
 * the two were never verified to agree. Both endpoints now call the single
 * shared `computeStockValuation()` in `inventory/valuation.service.ts`.
 * See `reports/inventory.service.ts` (`getInventoryValuation`) for the
 * caller.
 */

type LowStockRow = {
  stock_level_id: string;
  warehouse_id: string;
  warehouse_name: string;
  product_id: string;
  product_name: string;
  variant_id: string | null;
  variant_name: string | null;
  quantity: Prisma.Decimal;
  threshold: Prisma.Decimal;
};

function lowStockWhere(businessId: string, warehouseIds?: string[]) {
  const warehouseFilter = inIds(Prisma.sql`sl."warehouse_id"`, warehouseIds);
  return Prisma.sql`
    sl."tenant_id" = ${businessId}::uuid
    AND p."track_stock" = true
    AND COALESCE(sl."reorder_level", p."low_stock_threshold") IS NOT NULL
    AND sl."quantity" <= COALESCE(sl."reorder_level", p."low_stock_threshold")
    ${warehouseFilter}
  `;
}

export async function lowStockRows(params: {
  businessId: string;
  warehouseIds?: string[];
  skip: number;
  take: number;
}) {
  const { businessId, warehouseIds, skip, take } = params;
  return prisma.$queryRaw<LowStockRow[]>`
    SELECT
      sl."id" AS stock_level_id,
      sl."warehouse_id" AS warehouse_id,
      w."name" AS warehouse_name,
      sl."product_id" AS product_id,
      p."name" AS product_name,
      sl."variant_id" AS variant_id,
      pv."name" AS variant_name,
      sl."quantity" AS quantity,
      COALESCE(sl."reorder_level", p."low_stock_threshold") AS threshold
    FROM "stock_balances" sl
    JOIN "products" p ON p.id = sl."product_id" AND p."tenant_id" = sl."tenant_id"
    JOIN "warehouses" w ON w.id = sl."warehouse_id" AND w."tenant_id" = sl."tenant_id"
    LEFT JOIN "product_variants" pv ON pv.id = sl."variant_id" AND pv."tenant_id" = sl."tenant_id"
    WHERE ${lowStockWhere(businessId, warehouseIds)}
    ORDER BY (sl."quantity" - COALESCE(sl."reorder_level", p."low_stock_threshold")) ASC
    LIMIT ${take}
    OFFSET ${skip}
  `;
}

export async function lowStockCount(params: { businessId: string; warehouseIds?: string[] }) {
  const { businessId, warehouseIds } = params;
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(*)::bigint AS count
    FROM "stock_balances" sl
    JOIN "products" p ON p.id = sl."product_id" AND p."tenant_id" = sl."tenant_id"
    WHERE ${lowStockWhere(businessId, warehouseIds)}
  `;
  return Number(rows[0]?.count ?? 0n);
}

type PurchaseBucketRow = {
  bucket: Date;
  purchase_count: bigint;
  total: Prisma.Decimal;
};

export async function purchasesTimeSeries(params: {
  businessId: string;
  start: Date;
  end: Date;
  groupBy: GroupBy;
  timeZone: string;
  supplierId?: string;
}) {
  const { businessId, start, end, groupBy, timeZone, supplierId } = params;
  const supplierFilter = supplierId ? Prisma.sql`AND "supplier_id" = ${supplierId}::uuid` : Prisma.empty;
  return prisma.$queryRaw<PurchaseBucketRow[]>`
    SELECT
      ${localBucket(Prisma.sql`"received_at"`, groupBy, timeZone)} AS bucket,
      COUNT(*)::bigint AS purchase_count,
      COALESCE(SUM("total_amount"), 0) AS total
    FROM "goods_receipts"
    WHERE "tenant_id" = ${businessId}::uuid
      AND "status" = 'COMPLETED'
      AND "received_at" >= ${start}
      AND "received_at" < ${end}
      ${supplierFilter}
    GROUP BY bucket
    ORDER BY bucket ASC
  `;
}

type ProfitGroupRow = { key: string | null; revenue: Prisma.Decimal; cost: Prisma.Decimal };

/** Revenue and cost (net of returns) per branch or per cashier, from the same events as every profit figure. */
export async function profitByGroup(params: ProfitScope & { by: "branch" | "cashier" }) {
  const column = params.by === "branch" ? Prisma.sql`"branch_id"` : Prisma.sql`"cashier_id"`;
  return prisma.$queryRaw<ProfitGroupRow[]>`
    WITH ${profitEvents(params)}
    SELECT ${column}::text AS key, COALESCE(SUM(revenue), 0) AS revenue, COALESCE(SUM(cost), 0) AS cost
    FROM events
    GROUP BY ${column}
  `;
}
