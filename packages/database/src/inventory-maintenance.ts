import { Prisma, type PrismaClient } from "@prisma/client";

/**
 * Inventory checks and housekeeping shared by the API (on demand) and the
 * worker (on a schedule).
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** Advisory-lock key for one stock line. Every writer of a line takes this lock. */
export function stockLineLockKey(line: {
  businessId: string;
  warehouseId: string;
  productId: string;
  variantId?: string | null;
}) {
  return `stock:${line.businessId}:${line.warehouseId}:${line.productId}:${line.variantId ?? "none"}`;
}

export type ReconciliationCheck =
  | "BALANCE_VS_LEDGER"
  | "NEGATIVE_BALANCE"
  | "BATCH_VS_ALLOCATIONS"
  | "BALANCE_VS_BATCHES"
  | "BALANCE_VS_SERIALS"
  | "BALANCE_VS_COST_LAYERS"
  | "RESERVED_VS_RESERVATIONS";

export type ReconciliationIssue = {
  check: ReconciliationCheck;
  warehouseId: string | null;
  productId: string | null;
  variantId: string | null;
  batchId: string | null;
  /** What the source of truth says (ledger, allocations, reservations). */
  expected: string;
  /** What the derived figure says (balance, batch quantity, reserved). */
  actual: string;
};

type Row = {
  warehouse_id: string | null;
  product_id: string | null;
  variant_id: string | null;
  batch_id: string | null;
  expected: Prisma.Decimal | number | string;
  actual: Prisma.Decimal | number | string;
};

function issues(check: ReconciliationCheck, rows: Row[]): ReconciliationIssue[] {
  return rows.map((row) => ({
    check,
    warehouseId: row.warehouse_id,
    productId: row.product_id,
    variantId: row.variant_id,
    batchId: row.batch_id,
    expected: new Prisma.Decimal(row.expected).toFixed(3),
    actual: new Prisma.Decimal(row.actual).toFixed(3),
  }));
}

/**
 * Every invariant of the inventory engine, checked against one business.
 * An empty list means stock balances reconcile with the ledger (the Phase 3
 * acceptance criterion) and every projection agrees with its source.
 */
export async function findInventoryDiscrepancies(db: Db, businessId: string): Promise<ReconciliationIssue[]> {
  const tenant = Prisma.sql`${businessId}::uuid`;

  const [ledger, negative, batches, batchLines, serialLines, layers, reserved] = await Promise.all([
    // 1. stock_balances.quantity = SUM(inventory_movements.quantity) per line
    db.$queryRaw<Row[]>`
      WITH m AS (
        SELECT warehouse_id, product_id, variant_id, SUM(quantity) AS qty
        FROM inventory_movements WHERE tenant_id = ${tenant}
        GROUP BY warehouse_id, product_id, variant_id
      )
      SELECT COALESCE(b.warehouse_id, m.warehouse_id) AS warehouse_id,
             COALESCE(b.product_id, m.product_id) AS product_id,
             COALESCE(b.variant_id, m.variant_id) AS variant_id,
             NULL::uuid AS batch_id,
             COALESCE(m.qty, 0) AS expected, COALESCE(b.quantity, 0) AS actual
      FROM (SELECT * FROM stock_balances WHERE tenant_id = ${tenant}) b
      FULL OUTER JOIN m ON m.warehouse_id = b.warehouse_id AND m.product_id = b.product_id
        AND m.variant_id IS NOT DISTINCT FROM b.variant_id
      WHERE COALESCE(m.qty, 0) <> COALESCE(b.quantity, 0)`,
    // 2. no negative stock
    db.$queryRaw<Row[]>`
      SELECT warehouse_id, product_id, variant_id, NULL::uuid AS batch_id, 0 AS expected, quantity AS actual
      FROM stock_balances WHERE tenant_id = ${tenant} AND quantity < 0`,
    // 3. batch quantity = SUM(its allocations)
    db.$queryRaw<Row[]>`
      SELECT bt.warehouse_id, bt.product_id, bt.variant_id, bt.id AS batch_id,
             COALESCE(SUM(a.quantity), 0) AS expected, bt.quantity AS actual
      FROM inventory_batches bt
      LEFT JOIN inventory_movement_allocations a ON a.batch_id = bt.id
      WHERE bt.tenant_id = ${tenant}
      GROUP BY bt.id
      HAVING COALESCE(SUM(a.quantity), 0) <> bt.quantity`,
    // 4. batch-tracked lines: balance = SUM(batches)
    db.$queryRaw<Row[]>`
      SELECT b.warehouse_id, b.product_id, b.variant_id, NULL::uuid AS batch_id,
             COALESCE((SELECT SUM(bt.quantity) FROM inventory_batches bt
                       WHERE bt.tenant_id = b.tenant_id AND bt.warehouse_id = b.warehouse_id
                         AND bt.product_id = b.product_id AND bt.variant_id IS NOT DISTINCT FROM b.variant_id), 0) AS expected,
             b.quantity AS actual
      FROM stock_balances b JOIN products p ON p.id = b.product_id
      WHERE b.tenant_id = ${tenant} AND p.tracking_method = 'BATCH'
        AND b.quantity <> COALESCE((SELECT SUM(bt.quantity) FROM inventory_batches bt
                       WHERE bt.tenant_id = b.tenant_id AND bt.warehouse_id = b.warehouse_id
                         AND bt.product_id = b.product_id AND bt.variant_id IS NOT DISTINCT FROM b.variant_id), 0)`,
    // 5. serial-tracked lines: balance = COUNT(IN_STOCK serials)
    db.$queryRaw<Row[]>`
      SELECT b.warehouse_id, b.product_id, b.variant_id, NULL::uuid AS batch_id,
             (SELECT COUNT(*) FROM inventory_serial_numbers s
               WHERE s.tenant_id = b.tenant_id AND s.warehouse_id = b.warehouse_id AND s.product_id = b.product_id
                 AND s.variant_id IS NOT DISTINCT FROM b.variant_id AND s.status = 'IN_STOCK') AS expected,
             b.quantity AS actual
      FROM stock_balances b JOIN products p ON p.id = b.product_id
      WHERE b.tenant_id = ${tenant} AND p.tracking_method = 'SERIAL'
        AND b.quantity <> (SELECT COUNT(*) FROM inventory_serial_numbers s
               WHERE s.tenant_id = b.tenant_id AND s.warehouse_id = b.warehouse_id AND s.product_id = b.product_id
                 AND s.variant_id IS NOT DISTINCT FROM b.variant_id AND s.status = 'IN_STOCK')`,
    // 6. balance = SUM(open cost layers)
    db.$queryRaw<Row[]>`
      WITH l AS (
        SELECT warehouse_id, product_id, variant_id, SUM(remaining_quantity) AS qty
        FROM inventory_valuation_layers WHERE tenant_id = ${tenant}
        GROUP BY warehouse_id, product_id, variant_id
      )
      SELECT COALESCE(b.warehouse_id, l.warehouse_id) AS warehouse_id,
             COALESCE(b.product_id, l.product_id) AS product_id,
             COALESCE(b.variant_id, l.variant_id) AS variant_id,
             NULL::uuid AS batch_id,
             COALESCE(b.quantity, 0) AS expected, COALESCE(l.qty, 0) AS actual
      FROM (SELECT * FROM stock_balances WHERE tenant_id = ${tenant}) b
      FULL OUTER JOIN l ON l.warehouse_id = b.warehouse_id AND l.product_id = b.product_id
        AND l.variant_id IS NOT DISTINCT FROM b.variant_id
      WHERE COALESCE(l.qty, 0) <> COALESCE(b.quantity, 0)`,
    // 7. reserved = SUM(active reservations)
    db.$queryRaw<Row[]>`
      SELECT b.warehouse_id, b.product_id, b.variant_id, NULL::uuid AS batch_id,
             COALESCE((SELECT SUM(r.quantity) FROM inventory_reservations r
                       WHERE r.tenant_id = b.tenant_id AND r.warehouse_id = b.warehouse_id AND r.product_id = b.product_id
                         AND r.variant_id IS NOT DISTINCT FROM b.variant_id AND r.status = 'ACTIVE'), 0) AS expected,
             b.reserved_quantity AS actual
      FROM stock_balances b
      WHERE b.tenant_id = ${tenant}
        AND b.reserved_quantity <> COALESCE((SELECT SUM(r.quantity) FROM inventory_reservations r
                       WHERE r.tenant_id = b.tenant_id AND r.warehouse_id = b.warehouse_id AND r.product_id = b.product_id
                         AND r.variant_id IS NOT DISTINCT FROM b.variant_id AND r.status = 'ACTIVE'), 0)`,
  ]);

  return [
    ...issues("BALANCE_VS_LEDGER", ledger),
    ...issues("NEGATIVE_BALANCE", negative),
    ...issues("BATCH_VS_ALLOCATIONS", batches),
    ...issues("BALANCE_VS_BATCHES", batchLines),
    ...issues("BALANCE_VS_SERIALS", serialLines),
    ...issues("BALANCE_VS_COST_LAYERS", layers),
    ...issues("RESERVED_VS_RESERVATIONS", reserved),
  ];
}

/** Stores one reconciliation run. Read-only against stock: it never "fixes" anything. */
export async function runInventoryReconciliation(
  db: PrismaClient,
  args: { businessId: string; triggeredById?: string | null },
) {
  const found = await findInventoryDiscrepancies(db, args.businessId);
  return db.inventoryReconciliationRun.create({
    data: {
      businessId: args.businessId,
      status: found.length === 0 ? "OK" : "MISMATCH",
      issueCount: found.length,
      issues: found.slice(0, 500) as unknown as Prisma.InputJsonValue,
      triggeredById: args.triggeredById ?? null,
    },
  });
}

/**
 * Ends reservations past their expiry and gives the stock back to
 * "available". Safe to run concurrently and repeatedly: each reservation is
 * claimed with a status check under the stock-line lock, so it is released
 * exactly once.
 */
export async function expireReservations(db: PrismaClient, now = new Date()) {
  const due = await db.inventoryReservation.findMany({
    where: { status: "ACTIVE", expiresAt: { lte: now } },
    select: { id: true, businessId: true, warehouseId: true, productId: true, variantId: true },
    take: 500,
    orderBy: { expiresAt: "asc" },
  });
  let expired = 0;
  for (const reservation of due) {
    const done = await db.$transaction(async (tx) => {
      const key = stockLineLockKey(reservation);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const claimed = await tx.inventoryReservation.updateMany({
        where: { id: reservation.id, status: "ACTIVE" },
        data: { status: "EXPIRED", closedAt: now },
      });
      if (claimed.count === 0) return false;
      const row = await tx.inventoryReservation.findUniqueOrThrow({ where: { id: reservation.id } });
      await tx.stockLevel.updateMany({
        where: {
          businessId: row.businessId,
          warehouseId: row.warehouseId,
          productId: row.productId,
          variantId: row.variantId,
        },
        data: { reservedQuantity: { decrement: row.quantity } },
      });
      return true;
    });
    if (done) expired += 1;
  }
  return { expired };
}
