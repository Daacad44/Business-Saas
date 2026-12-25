import { Prisma, type FindingSeverity, type PrismaClient } from "@prisma/client";
import { robustStats } from "./forecast.js";

/** Kinds of finding the scan can raise. */
export const FINDING_KINDS = [
  "REVENUE_SPIKE",
  "REVENUE_DROP",
  "HIGH_DISCOUNT",
  "BELOW_COST_SALE",
  "VOID_SPIKE",
  "LARGE_ADJUSTMENT",
  "CASH_VARIANCE",
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

type Finding = {
  kind: FindingKind;
  severity: FindingSeverity;
  day: string;
  branchId: string | null;
  subjectType: string;
  subjectId: string | null;
  metrics: Record<string, string | number | null>;
  dedupeKey: string;
};

const HISTORY_DAYS = 28;
const n = (value: Prisma.Decimal | number | bigint | null) => Number(value ?? 0);
const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2);

/**
 * Looks for things a manager should see: revenue far outside a branch's
 * normal range, big discounts, sales below cost, many voids by one cashier,
 * large stock write-offs and cash drawers that did not balance. Compares
 * each branch with its own recent history, so a busy shop and a quiet one
 * are judged fairly. Safe to run again: each finding is stored once.
 */
export async function scanAnomalies(db: PrismaClient, businessId: string, options: { lookbackDays?: number } = {}) {
  const lookback = options.lookbackDays ?? 2;
  const business = await db.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
  const tz = business.timezone;
  const localDay = (column: Prisma.Sql) => Prisma.sql`((${column}) AT TIME ZONE 'UTC' AT TIME ZONE ${tz})::date`;
  const [row] = await db.$queryRaw<Array<{ today: Date }>>`SELECT (now() AT TIME ZONE ${tz})::date AS today`;
  const today = row!.today;
  const since = new Date(Date.now() - (HISTORY_DAYS + lookback + 2) * 86_400_000);
  const recent = new Date(Date.now() - (lookback + 1) * 86_400_000);
  const iso = (value: Date) => value.toISOString().slice(0, 10);
  const todayIso = iso(today);
  const targetDays = new Set(
    Array.from({ length: lookback + 1 }, (_, back) => iso(new Date(today.getTime() - back * 86_400_000))),
  );
  const completed = (day: string) => targetDays.has(day) && day < todayIso;
  const findings: Finding[] = [];

  // ---- Revenue per branch per day, against the branch's last 28 days ----
  const daily = await db.$queryRaw<Array<{ branch_id: string; day: Date; total: Prisma.Decimal }>>`
    SELECT s."branch_id", ${localDay(Prisma.sql`s."sold_at"`)} AS day, SUM(s."total_amount") AS total
    FROM "sales" s
    WHERE s."tenant_id" = ${businessId}::uuid AND s."status" = 'COMPLETED' AND s."sold_at" >= ${since}
    GROUP BY s."branch_id", day`;
  const byBranch = new Map<string, Map<string, number>>();
  for (const row of daily) {
    const map = byBranch.get(row.branch_id) ?? new Map<string, number>();
    map.set(iso(row.day), n(row.total));
    byBranch.set(row.branch_id, map);
  }
  for (const [branchId, days] of byBranch) {
    const first = [...days.keys()].sort()[0]!;
    for (const day of targetDays) {
      if (!completed(day)) continue;
      const history: number[] = [];
      for (let back = 1; back <= HISTORY_DAYS; back += 1) {
        const previous = iso(new Date(Date.parse(day) - back * 86_400_000));
        if (previous >= first) history.push(days.get(previous) ?? 0);
      }
      if (history.filter((value) => value > 0).length < 14) continue; // too little history to judge
      const actual = days.get(day) ?? 0;
      const { median, mad } = robustStats(history);
      const spread = Math.max(mad, median * 0.1, 1);
      const score = (actual - median) / spread;
      const gap = Math.abs(actual - median);
      if (Math.abs(score) < 4 || gap < Math.max(20, median * 0.5)) continue;
      const kind = score > 0 ? "REVENUE_SPIKE" : "REVENUE_DROP";
      findings.push({
        kind,
        severity: Math.abs(score) >= 8 ? "HIGH" : "MEDIUM",
        day,
        branchId,
        subjectType: "Branch",
        subjectId: branchId,
        metrics: {
          actual: money(actual),
          typical: money(median),
          low: money(median - 3 * spread),
          high: money(median + 3 * spread),
        },
        dedupeKey: `${kind}:${branchId}:${day}`,
      });
    }
  }

  // ---- Big discounts ----
  const discounted = await db.$queryRaw<
    Array<{
      id: string;
      sale_number: string;
      branch_id: string;
      cashier_id: string | null;
      day: Date;
      discount: Prisma.Decimal;
      gross: Prisma.Decimal;
    }>
  >`
    SELECT s."id", s."sale_number", s."branch_id", s."cashier_id", ${localDay(Prisma.sql`s."sold_at"`)} AS day,
      s."discount_amount" + COALESCE((SELECT SUM(si."discount_amount") FROM "sale_items" si WHERE si."sale_id" = s."id"), 0) AS discount,
      s."total_amount" + s."discount_amount" + COALESCE((SELECT SUM(si."discount_amount") FROM "sale_items" si WHERE si."sale_id" = s."id"), 0) AS gross
    FROM "sales" s
    WHERE s."tenant_id" = ${businessId}::uuid AND s."status" = 'COMPLETED' AND s."sold_at" >= ${recent}`;
  for (const sale of discounted) {
    const day = iso(sale.day);
    const discount = n(sale.discount);
    const gross = n(sale.gross);
    if (!targetDays.has(day) || gross <= 0 || discount < 5) continue;
    const share = discount / gross;
    if (share < 0.3) continue;
    findings.push({
      kind: "HIGH_DISCOUNT",
      severity: share >= 0.5 ? "HIGH" : "MEDIUM",
      day,
      branchId: sale.branch_id,
      subjectType: "Sale",
      subjectId: sale.id,
      metrics: {
        saleNumber: sale.sale_number,
        discount: money(discount),
        before: money(gross),
        percent: Math.round(share * 100),
        cashierId: sale.cashier_id,
      },
      dedupeKey: `HIGH_DISCOUNT:${sale.id}`,
    });
  }

  // ---- Sold below cost ----
  const belowCost = await db.$queryRaw<
    Array<{ id: string; sale_number: string; branch_id: string; day: Date; loss: Prisma.Decimal; lines: bigint }>
  >`
    SELECT s."id", s."sale_number", s."branch_id", ${localDay(Prisma.sql`s."sold_at"`)} AS day,
      SUM(si."cost_price_snapshot" * si."quantity" - (si."total_amount" - si."tax_amount")) AS loss, COUNT(*)::bigint AS lines
    FROM "sale_items" si JOIN "sales" s ON s."id" = si."sale_id"
    WHERE si."tenant_id" = ${businessId}::uuid AND s."status" = 'COMPLETED' AND s."sold_at" >= ${recent}
      AND si."cost_price_snapshot" > 0 AND si."quantity" > 0
      AND (si."total_amount" - si."tax_amount") < si."cost_price_snapshot" * si."quantity" * 0.98
    GROUP BY s."id"`;
  for (const sale of belowCost) {
    const day = iso(sale.day);
    if (!targetDays.has(day) || n(sale.loss) < 1) continue;
    findings.push({
      kind: "BELOW_COST_SALE",
      severity: n(sale.loss) >= 50 ? "HIGH" : "MEDIUM",
      day,
      branchId: sale.branch_id,
      subjectType: "Sale",
      subjectId: sale.id,
      metrics: { saleNumber: sale.sale_number, loss: money(n(sale.loss)), lines: Number(sale.lines) },
      dedupeKey: `BELOW_COST_SALE:${sale.id}`,
    });
  }

  // ---- Voids per cashier ----
  const voids = await db.$queryRaw<Array<{ cashier_id: string | null; branch_id: string; day: Date; count: bigint }>>`
    SELECT s."cashier_id", s."branch_id", ${localDay(Prisma.sql`s."sold_at"`)} AS day, COUNT(*)::bigint AS count
    FROM "sales" s
    WHERE s."tenant_id" = ${businessId}::uuid AND s."status" = 'VOIDED' AND s."sold_at" >= ${since}
    GROUP BY s."cashier_id", s."branch_id", day`;
  for (const row of voids) {
    const day = iso(row.day);
    if (!completed(day) || !row.cashier_id) continue;
    const count = Number(row.count);
    const before = voids.filter(
      (other) =>
        other.cashier_id === row.cashier_id &&
        iso(other.day) < day &&
        iso(other.day) >= iso(new Date(Date.parse(day) - HISTORY_DAYS * 86_400_000)),
    );
    const usual = before.reduce((sum, other) => sum + Number(other.count), 0) / HISTORY_DAYS;
    if (count < 3 || count < usual * 3) continue;
    findings.push({
      kind: "VOID_SPIKE",
      severity: count >= 10 ? "HIGH" : "MEDIUM",
      day,
      branchId: row.branch_id,
      subjectType: "User",
      subjectId: row.cashier_id,
      metrics: { voids: count, usual: Math.round(usual * 10) / 10 },
      dedupeKey: `VOID_SPIKE:${row.cashier_id}:${row.branch_id}:${day}`,
    });
  }

  // ---- Large stock write-offs ----
  const adjustments = await db.$queryRaw<
    Array<{
      id: string;
      branch_id: string;
      product_id: string;
      name: string;
      day: Date;
      quantity: Prisma.Decimal;
      value: Prisma.Decimal;
      performed_by_id: string | null;
      reason: string | null;
    }>
  >`
    SELECT m."id", w."branch_id", m."product_id", p."name", ${localDay(Prisma.sql`m."created_at"`)} AS day, m."quantity",
      m."quantity" * COALESCE(m."unit_cost", p."cost_price") AS value, m."performed_by_id", m."reason"
    FROM "inventory_movements" m
    JOIN "warehouses" w ON w."id" = m."warehouse_id"
    JOIN "products" p ON p."id" = m."product_id"
    WHERE m."tenant_id" = ${businessId}::uuid AND m."type" = 'ADJUSTMENT_OUT'
      AND m."created_at" >= ${new Date(Date.now() - 90 * 86_400_000)}`;
  const adjustmentValues = adjustments.map((row) => n(row.value));
  const typicalAdjustment = robustStats(adjustmentValues).median;
  for (const row of adjustments) {
    const day = iso(row.day);
    const value = n(row.value);
    const threshold = Math.max(50, typicalAdjustment * 3);
    if (!targetDays.has(day) || value < threshold) continue;
    findings.push({
      kind: "LARGE_ADJUSTMENT",
      severity: value >= Math.max(200, typicalAdjustment * 10) ? "HIGH" : "MEDIUM",
      day,
      branchId: row.branch_id,
      subjectType: "Product",
      subjectId: row.product_id,
      metrics: {
        product: row.name,
        quantity: n(row.quantity),
        value: money(value),
        typical: money(typicalAdjustment),
        reason: row.reason,
        performedById: row.performed_by_id,
      },
      dedupeKey: `LARGE_ADJUSTMENT:${row.id}`,
    });
  }

  // ---- Cash drawers that did not balance ----
  const drawers = await db.$queryRaw<
    Array<{
      id: string;
      branch_id: string;
      cashier_id: string;
      day: Date;
      variance: Prisma.Decimal;
      expected: Prisma.Decimal | null;
    }>
  >`
    SELECT c."id", t."branch_id", c."cashier_id", ${localDay(Prisma.sql`c."closed_at"`)} AS day, c."cash_variance" AS variance, c."expected_cash" AS expected
    FROM "cashier_sessions" c JOIN "pos_terminals" t ON t."id" = c."terminal_id"
    WHERE c."tenant_id" = ${businessId}::uuid AND c."status" = 'CLOSED' AND c."closed_at" >= ${recent} AND c."cash_variance" <> 0`;
  for (const drawer of drawers) {
    const day = iso(drawer.day);
    const variance = n(drawer.variance);
    if (!targetDays.has(day) || Math.abs(variance) < Math.max(5, Math.abs(n(drawer.expected)) * 0.01)) continue;
    findings.push({
      kind: "CASH_VARIANCE",
      severity: Math.abs(variance) >= 50 ? "HIGH" : "MEDIUM",
      day,
      branchId: drawer.branch_id,
      subjectType: "CashierSession",
      subjectId: drawer.id,
      metrics: { variance: money(variance), expected: money(n(drawer.expected)), cashierId: drawer.cashier_id },
      dedupeKey: `CASH_VARIANCE:${drawer.id}`,
    });
  }

  if (findings.length === 0) return { found: 0, created: 0 };
  const created = await db.intelligenceFinding.createMany({
    data: findings.map((finding) => ({
      businessId,
      kind: finding.kind,
      severity: finding.severity,
      day: new Date(`${finding.day}T00:00:00Z`),
      branchId: finding.branchId,
      subjectType: finding.subjectType,
      subjectId: finding.subjectId,
      metrics: finding.metrics,
      dedupeKey: finding.dedupeKey,
    })),
    skipDuplicates: true,
  });
  return { found: findings.length, created: created.count };
}
