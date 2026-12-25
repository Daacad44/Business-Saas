import { createHash } from "node:crypto";
import { Prisma, type JournalSource, type PrismaClient } from "@prisma/client";
import { ensureLedger, paymentMethodAccounts, systemAccounts, type SystemAccountKey } from "./chart.js";
import { postEntry, reverseEntry, type DraftLine } from "./post.js";

/**
 * The posting engine (blueprint 13): turns business documents into balanced
 * journal entries. It runs after the fact (worker every few minutes, and
 * before every accounting report), so a sale never waits for, or fails
 * because of, the ledger.
 *
 * Every entry carries a `sourceKey`, unique per business, so a document is
 * posted at most once however many times this runs, and two runs at once
 * cannot both post it.
 *
 * Documents that can still change (expenses, a cash drawer whose count was
 * reopened by a late offline sale) carry a fingerprint in their key: when
 * the document no longer matches its entry, the entry is reversed and a new
 * one posted. Posted entries themselves never change.
 */

const ZERO = new Prisma.Decimal(0);
const D = (value: Prisma.Decimal | null | undefined) => value ?? ZERO;

type Ctx = {
  businessId: string;
  timeZone: string;
  acc: Record<SystemAccountKey, string>;
  pay: (method: Parameters<Awaited<ReturnType<typeof paymentMethodAccounts>>>[0]) => string;
};

type Built = { date: Date; memo: string; lines: DraftLine[] } | null;

type Source = {
  source: JournalSource;
  pending: (db: PrismaClient, businessId: string, limit: number) => Promise<string[]>;
  build: (db: Prisma.TransactionClient, ctx: Ctx, id: string) => Promise<Built>;
};

function ids(rows: Array<{ id: string }>) {
  return rows.map((row) => row.id);
}

const notPosted = (prefix: string, alias: string) =>
  Prisma.sql`NOT EXISTS (SELECT 1 FROM "journal_entries" je WHERE je."tenant_id" = ${Prisma.raw(alias)}."tenant_id"
    AND je."source_key" = ${prefix} || ${Prisma.raw(alias)}."id"::text)`;

/** Cost of stock movements: |quantity| x unit cost. */
async function movementCost(db: Prisma.TransactionClient, where: Prisma.StockMovementWhereInput) {
  const rows = await db.stockMovement.findMany({ where, select: { quantity: true, unitCost: true } });
  return rows.reduce((sum, row) => sum.plus(row.quantity.abs().times(D(row.unitCost))), ZERO).toDecimalPlaces(2);
}

const party = (type: "CUSTOMER" | "SUPPLIER", id: string | null) => (id ? { partyType: type, partyId: id } : {});

export const SOURCES: Source[] = [
  {
    source: "SALE",
    pending: async (db, businessId, limit) =>
      ids(
        await db.$queryRaw<Array<{ id: string }>>`
        SELECT s."id"::text AS id FROM "sales" s
        WHERE s."tenant_id" = ${businessId}::uuid AND s."status" = 'COMPLETED'
          AND (s."total_amount" > 0 OR EXISTS (
            SELECT 1 FROM "inventory_movements" m WHERE m."tenant_id" = s."tenant_id" AND m."type" = 'SALE_OUT'
              AND m."unit_cost" > 0
              AND ((m."reference_type" = 'SALE' AND m."reference_id" = s."id"::text)
                OR (m."reference_type" = 'SALE_BUNDLE_ITEM' AND m."reference_id" IN (
                  SELECT si."id"::text FROM "sale_items" si WHERE si."sale_id" = s."id")))))
          AND ${notPosted("SALE:", "s")}
        ORDER BY s."sold_at" LIMIT ${limit}`,
      ),
    build: async (db, ctx, id) => {
      const sale = await db.sale.findUniqueOrThrow({ where: { id }, include: { items: { select: { id: true } } } });
      const cost = await movementCost(db, {
        businessId: ctx.businessId,
        type: "SALE_OUT",
        OR: [
          { referenceType: "SALE", referenceId: sale.id },
          { referenceType: "SALE_BUNDLE_ITEM", referenceId: { in: sale.items.map((item) => item.id) } },
        ],
      });
      return {
        date: sale.soldAt,
        memo: `Sale ${sale.saleNumber}`,
        lines: [
          { accountId: ctx.acc.ACCOUNTS_RECEIVABLE, debit: sale.totalAmount, ...party("CUSTOMER", sale.customerId) },
          { accountId: ctx.acc.SALES, credit: sale.totalAmount.minus(sale.taxAmount) },
          { accountId: ctx.acc.TAX_PAYABLE, credit: sale.taxAmount },
          { accountId: ctx.acc.COGS, debit: cost },
          { accountId: ctx.acc.INVENTORY, credit: cost },
        ],
      };
    },
  },
  {
    source: "SALE_RETURN",
    pending: async (db, businessId, limit) =>
      ids(
        await db.$queryRaw<Array<{ id: string }>>`
        SELECT r."id"::text AS id FROM "sales_returns" r
        WHERE r."tenant_id" = ${businessId}::uuid AND r."status" = 'COMPLETED' AND ${notPosted("SALE_RETURN:", "r")}
        ORDER BY r."returned_at" LIMIT ${limit}`,
      ),
    build: async (db, ctx, id) => {
      const ret = await db.salesReturn.findUniqueOrThrow({
        where: { id },
        include: { items: { select: { id: true } } },
      });
      const cost = await movementCost(db, {
        businessId: ctx.businessId,
        type: "RETURN_IN",
        OR: [
          { referenceType: "SALES_RETURN", referenceId: ret.id },
          { referenceType: "SALES_RETURN_BUNDLE_ITEM", referenceId: { in: ret.items.map((item) => item.id) } },
        ],
      });
      return {
        date: ret.returnedAt,
        memo: `Sales return ${ret.returnNumber}`,
        lines: [
          { accountId: ctx.acc.SALES_RETURNS, debit: ret.totalAmount },
          { accountId: ctx.acc.ACCOUNTS_RECEIVABLE, credit: ret.totalAmount, ...party("CUSTOMER", ret.customerId) },
          { accountId: ctx.acc.INVENTORY, debit: cost },
          { accountId: ctx.acc.COGS, credit: cost },
        ],
      };
    },
  },
  {
    source: "CUSTOMER_PAYMENT",
    pending: async (db, businessId, limit) =>
      ids(
        await db.$queryRaw<Array<{ id: string }>>`
        SELECT p."id"::text AS id FROM "payments" p
        WHERE p."tenant_id" = ${businessId}::uuid AND p."status" = 'COMPLETED' AND p."amount" > 0
          AND ${notPosted("PAYMENT:", "p")}
        ORDER BY p."paid_at" LIMIT ${limit}`,
      ),
    build: async (db, ctx, id) => {
      const payment = await db.payment.findUniqueOrThrow({
        where: { id },
        include: { invoice: { select: { customerId: true, invoiceNumber: true } } },
      });
      const customerId = payment.invoice?.customerId ?? payment.customerId;
      // A credit note settles the receivable without money: an allowance.
      const moneyAccount = payment.method === "CREDIT_NOTE" ? ctx.acc.SALES_RETURNS : ctx.pay(payment.method);
      const ref = payment.invoice?.invoiceNumber ?? payment.reference ?? "";
      return payment.kind === "REFUND"
        ? {
            date: payment.paidAt,
            memo: `Refund ${ref}`.trim(),
            lines: [
              { accountId: ctx.acc.ACCOUNTS_RECEIVABLE, debit: payment.amount, ...party("CUSTOMER", customerId) },
              { accountId: moneyAccount, credit: payment.amount },
            ],
          }
        : {
            date: payment.paidAt,
            memo: `Payment ${ref}`.trim(),
            lines: [
              { accountId: moneyAccount, debit: payment.amount },
              { accountId: ctx.acc.ACCOUNTS_RECEIVABLE, credit: payment.amount, ...party("CUSTOMER", customerId) },
            ],
          };
    },
  },
  {
    source: "PURCHASE",
    pending: async (db, businessId, limit) =>
      ids(
        await db.$queryRaw<Array<{ id: string }>>`
        SELECT g."id"::text AS id FROM "goods_receipts" g
        WHERE g."tenant_id" = ${businessId}::uuid AND g."status" <> 'CANCELLED' AND ${notPosted("PURCHASE:", "g")}
        ORDER BY g."received_at" LIMIT ${limit}`,
      ),
    build: async (db, ctx, id) => {
      const purchase = await db.purchase.findUniqueOrThrow({
        where: { id },
        include: { items: { select: { totalCost: true } } },
      });
      const goods = purchase.items.reduce((sum, item) => sum.plus(item.totalCost), ZERO);
      return {
        date: purchase.receivedAt,
        memo: `Goods received ${purchase.purchaseNumber}`,
        lines: [
          { accountId: ctx.acc.INVENTORY, debit: goods },
          { accountId: ctx.acc.INPUT_TAX, debit: purchase.taxAmount },
          {
            accountId: ctx.acc.ACCOUNTS_PAYABLE,
            credit: goods.plus(purchase.taxAmount),
            ...party("SUPPLIER", purchase.supplierId),
          },
        ],
      };
    },
  },
  {
    source: "SUPPLIER_INVOICE",
    pending: async (db, businessId, limit) =>
      ids(
        await db.$queryRaw<Array<{ id: string }>>`
        SELECT i."id"::text AS id FROM "supplier_invoices" i
        WHERE i."tenant_id" = ${businessId}::uuid AND i."status" = 'APPROVED' AND i."variance" <> 0
          AND ${notPosted("SUPPLIER_INVOICE:", "i")}
        ORDER BY i."approved_at" LIMIT ${limit}`,
      ),
    build: async (db, ctx, id) => {
      const invoice = await db.supplierInvoice.findUniqueOrThrow({ where: { id } });
      const more = invoice.variance.gt(0);
      const amount = invoice.variance.abs();
      return {
        date: invoice.approvedAt ?? invoice.invoiceDate,
        memo: `Supplier invoice ${invoice.invoiceNumber}: approved difference`,
        lines: [
          { accountId: ctx.acc.PURCHASE_VARIANCE, debit: more ? amount : ZERO, credit: more ? ZERO : amount },
          {
            accountId: ctx.acc.ACCOUNTS_PAYABLE,
            debit: more ? ZERO : amount,
            credit: more ? amount : ZERO,
            ...party("SUPPLIER", invoice.supplierId),
          },
        ],
      };
    },
  },
  {
    source: "PURCHASE_RETURN",
    pending: async (db, businessId, limit) =>
      ids(
        await db.$queryRaw<Array<{ id: string }>>`
        SELECT r."id"::text AS id FROM "purchase_returns" r
        WHERE r."tenant_id" = ${businessId}::uuid AND r."status" = 'COMPLETED' AND ${notPosted("PURCHASE_RETURN:", "r")}
        ORDER BY r."returned_at" LIMIT ${limit}`,
      ),
    build: async (db, ctx, id) => {
      const ret = await db.purchaseReturn.findUniqueOrThrow({ where: { id } });
      const cost = await movementCost(db, {
        businessId: ctx.businessId,
        type: "RETURN_OUT",
        referenceType: "purchase_return",
        referenceId: ret.id,
      });
      const difference = ret.totalAmount.minus(cost);
      return {
        date: ret.returnedAt,
        memo: `Returned to supplier ${ret.returnNumber}`,
        lines: [
          { accountId: ctx.acc.ACCOUNTS_PAYABLE, debit: ret.totalAmount, ...party("SUPPLIER", ret.supplierId) },
          { accountId: ctx.acc.INVENTORY, credit: cost },
          {
            accountId: ctx.acc.PURCHASE_VARIANCE,
            debit: difference.lt(0) ? difference.negated() : ZERO,
            credit: difference.gt(0) ? difference : ZERO,
          },
        ],
      };
    },
  },
  {
    source: "SUPPLIER_PAYMENT",
    pending: async (db, businessId, limit) =>
      ids(
        await db.$queryRaw<Array<{ id: string }>>`
        SELECT p."id"::text AS id FROM "supplier_payments" p
        WHERE p."tenant_id" = ${businessId}::uuid AND p."amount" > 0 AND ${notPosted("SUPPLIER_PAYMENT:", "p")}
        ORDER BY p."paid_at" LIMIT ${limit}`,
      ),
    build: async (db, ctx, id) => {
      const payment = await db.supplierPayment.findUniqueOrThrow({ where: { id } });
      return {
        date: payment.paidAt,
        memo: `Supplier payment${payment.reference ? ` ${payment.reference}` : ""}`,
        lines: [
          { accountId: ctx.acc.ACCOUNTS_PAYABLE, debit: payment.amount, ...party("SUPPLIER", payment.supplierId) },
          { accountId: ctx.pay(payment.method), credit: payment.amount },
        ],
      };
    },
  },
  {
    source: "STOCK_MOVEMENT",
    pending: async (db, businessId, limit) =>
      ids(
        await db.$queryRaw<Array<{ id: string }>>`
        SELECT m."id"::text AS id FROM "inventory_movements" m
        WHERE m."tenant_id" = ${businessId}::uuid
          AND m."type" IN ('OPENING_BALANCE', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT') AND m."unit_cost" > 0
          AND ${notPosted("STOCK_MOVEMENT:", "m")}
        ORDER BY m."created_at" LIMIT ${limit}`,
      ),
    build: async (db, ctx, id) => {
      const movement = await db.stockMovement.findUniqueOrThrow({
        where: { id },
        include: { product: { select: { name: true } } },
      });
      const value = movement.quantity.abs().times(D(movement.unitCost)).toDecimalPlaces(2);
      const into = movement.type !== "ADJUSTMENT_OUT";
      const other =
        movement.type === "OPENING_BALANCE"
          ? ctx.acc.OPENING_BALANCE
          : into
            ? ctx.acc.INVENTORY_GAIN
            : ctx.acc.INVENTORY_LOSS;
      const label = movement.type === "OPENING_BALANCE" ? "Opening stock" : into ? "Stock found" : "Stock lost";
      return {
        date: movement.createdAt,
        memo: `${label}: ${movement.product.name}`,
        lines: [
          { accountId: ctx.acc.INVENTORY, debit: into ? value : ZERO, credit: into ? ZERO : value },
          { accountId: other, debit: into ? ZERO : value, credit: into ? value : ZERO },
        ],
      };
    },
  },
];

/** A short, stable fingerprint of what a changeable document says. */
function fingerprint(parts: Array<string | null | undefined>) {
  return createHash("sha256")
    .update(parts.map((part) => part ?? "").join("|"))
    .digest("hex")
    .slice(0, 16);
}

type Expected = { sourceId: string; fp: string; build: () => Built };

/**
 * Documents that may still change. Each run compares every document with its
 * live (unreversed) entry; a mismatch is reversed and posted again, and an
 * entry whose document is gone is reversed.
 */
async function syncChangeable(
  db: PrismaClient,
  ctx: Ctx,
  source: JournalSource,
  expected: Expected[],
  result: SyncResult,
  userId: string | null,
) {
  const live = await db.journalEntry.findMany({
    where: { businessId: ctx.businessId, source, status: "POSTED", reversal: null },
    select: { id: true, sourceId: true, sourceKey: true },
  });
  const liveBySource = new Map(live.map((entry) => [entry.sourceId, entry]));
  const wanted = new Map(expected.map((row) => [row.sourceId, row]));

  for (const entry of live) {
    const want = entry.sourceId ? wanted.get(entry.sourceId) : undefined;
    const keyFp = entry.sourceKey?.split(":")[2];
    if (want && want.fp === keyFp) continue;
    await guarded(result, source, entry.sourceId ?? entry.id, () =>
      db.$transaction((tx) =>
        reverseEntry(tx, {
          businessId: ctx.businessId,
          timeZone: ctx.timeZone,
          entryId: entry.id,
          userId,
          memo: "Document changed or removed",
        }),
      ),
    );
    if (entry.sourceId) liveBySource.delete(entry.sourceId);
  }

  for (const row of expected) {
    if (liveBySource.has(row.sourceId)) continue;
    const built = row.build();
    if (!built) continue;
    const version = await db.journalEntry.count({
      where: { businessId: ctx.businessId, source, sourceId: row.sourceId },
    });
    await guarded(result, source, row.sourceId, () =>
      db.$transaction((tx) =>
        postEntry(tx, {
          businessId: ctx.businessId,
          timeZone: ctx.timeZone,
          date: built.date,
          source,
          sourceId: row.sourceId,
          sourceKey: `${source}:${row.sourceId}:${row.fp}:${version}`,
          memo: built.memo,
          lines: built.lines,
          userId,
        }),
      ),
    );
  }
}

export type SyncResult = {
  posted: number;
  reversed: number;
  failed: Array<{ source: JournalSource; id: string; message: string }>;
};

async function guarded(result: SyncResult, source: JournalSource, id: string, work: () => Promise<unknown>) {
  try {
    const entry = (await work()) as { source?: JournalSource } | null;
    if (entry) {
      if (entry.source === "REVERSAL") result.reversed += 1;
      else result.posted += 1;
    }
  } catch (error) {
    // Posted meanwhile by another run.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;
    result.failed.push({ source, id, message: error instanceof Error ? error.message : "unknown error" });
  }
}

/**
 * Posts every document the ledger does not have yet, oldest first, up to
 * `limit` per kind. Each document is its own transaction: one bad document
 * is reported and the rest still post.
 */
export async function postPendingDocuments(
  db: PrismaClient,
  args: { businessId: string; limit?: number; userId?: string | null },
): Promise<SyncResult> {
  const limit = args.limit ?? 500;
  const result: SyncResult = { posted: 0, reversed: 0, failed: [] };
  const business = await db.business.findUniqueOrThrow({ where: { id: args.businessId }, select: { timezone: true } });
  await ensureLedger(db, args.businessId);
  const acc = await systemAccounts(db, args.businessId);
  const ctx: Ctx = {
    businessId: args.businessId,
    timeZone: business.timezone,
    acc,
    pay: await paymentMethodAccounts(db, args.businessId, acc.CASH),
  };

  const prefixes: Record<string, string> = {
    SALE: "SALE:",
    SALE_RETURN: "SALE_RETURN:",
    CUSTOMER_PAYMENT: "PAYMENT:",
    PURCHASE: "PURCHASE:",
    SUPPLIER_INVOICE: "SUPPLIER_INVOICE:",
    PURCHASE_RETURN: "PURCHASE_RETURN:",
    SUPPLIER_PAYMENT: "SUPPLIER_PAYMENT:",
    STOCK_MOVEMENT: "STOCK_MOVEMENT:",
  };
  for (const source of SOURCES) {
    const pending = await source.pending(db, args.businessId, limit);
    for (const id of pending) {
      await guarded(result, source.source, id, () =>
        db.$transaction(async (tx) => {
          const built = await source.build(tx, ctx, id);
          if (!built) return null;
          const kind: JournalSource =
            source.source === "CUSTOMER_PAYMENT" && built.memo.startsWith("Refund") ? "CUSTOMER_REFUND" : source.source;
          return postEntry(tx, {
            businessId: args.businessId,
            timeZone: ctx.timeZone,
            date: built.date,
            source: kind,
            sourceId: id,
            sourceKey: `${prefixes[source.source]}${id}`,
            memo: built.memo,
            lines: built.lines,
            userId: args.userId ?? null,
          });
        }),
      );
    }
  }

  // Expenses: editable and deletable in the expenses screen.
  const [expenses, categories] = await Promise.all([
    db.expense.findMany({ where: { businessId: args.businessId } }),
    db.expenseCategory.findMany({ where: { businessId: args.businessId }, select: { id: true, accountId: true } }),
  ]);
  const categoryAccount = new Map(categories.map((row) => [row.id, row.accountId]));
  await syncChangeable(
    db,
    ctx,
    "EXPENSE",
    expenses
      .filter((expense) => expense.amount.gt(0))
      .map((expense) => {
        const expenseAccount = categoryAccount.get(expense.categoryId) ?? acc.GENERAL_EXPENSES;
        const moneyAccount = ctx.pay(expense.method);
        return {
          sourceId: expense.id,
          fp: fingerprint([expense.amount.toFixed(2), expenseAccount, moneyAccount, expense.expenseDate.toISOString()]),
          build: () => ({
            date: expense.expenseDate,
            memo: `Expense: ${expense.description}`.slice(0, 240),
            lines: [
              { accountId: expenseAccount, debit: expense.amount },
              { accountId: moneyAccount, credit: expense.amount },
            ],
          }),
        };
      }),
    result,
    args.userId ?? null,
  );

  // Cash drawers: a late offline sale can change a closed drawer's difference.
  const sessions = await db.cashierSession.findMany({
    where: { businessId: args.businessId, status: "CLOSED", cashVariance: { not: null } },
    select: { id: true, cashVariance: true, closedAt: true, openedAt: true },
  });
  await syncChangeable(
    db,
    ctx,
    "CASH_DRAWER",
    sessions
      .filter((session) => !D(session.cashVariance).isZero())
      .map((session) => {
        const variance = D(session.cashVariance);
        const over = variance.gt(0);
        const amount = variance.abs();
        return {
          sourceId: session.id,
          fp: fingerprint([variance.toFixed(2)]),
          build: () => ({
            date: session.closedAt ?? session.openedAt,
            memo: over ? "Cash drawer over" : "Cash drawer short",
            lines: [
              { accountId: acc.CASH, debit: over ? amount : ZERO, credit: over ? ZERO : amount },
              { accountId: acc.CASH_OVER_SHORT, debit: over ? ZERO : amount, credit: over ? amount : ZERO },
            ],
          }),
        };
      }),
    result,
    args.userId ?? null,
  );

  return result;
}

/** How many documents are waiting to be posted, by kind (a cheap health figure). */
export async function pendingDocumentCount(db: PrismaClient, businessId: string, cap = 1000) {
  let total = 0;
  for (const source of SOURCES) total += (await source.pending(db, businessId, cap)).length;
  return total;
}
