import type { Prisma } from "@prisma/client";

/**
 * Row locks for read-modify-write money paths.
 *
 * Postgres runs these transactions at READ COMMITTED, so two requests that
 * both read `amountDue`, both decide the payment fits, and both write would
 * otherwise each succeed. Taking the row lock BEFORE the read makes the
 * second request wait and then see the first one's result.
 *
 * `FOR NO KEY UPDATE` (not `FOR UPDATE`) is deliberate: it does not conflict
 * with the `FOR KEY SHARE` locks Postgres takes for foreign-key checks, so
 * inserting a row that references the locked one is not blocked.
 *
 * LOCK ORDER, to stay deadlock-free: document (invoice / purchase order),
 * then sequence number, then stock lines (sorted), then customer. On the
 * purchasing side the supplier is always locked before its purchases.
 */
export async function lockInvoice(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "sales_invoices" WHERE "id" = ${id}::uuid FOR NO KEY UPDATE`;
}

export async function lockCustomer(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "customers" WHERE "id" = ${id}::uuid FOR NO KEY UPDATE`;
}

export async function lockSupplier(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "suppliers" WHERE "id" = ${id}::uuid FOR NO KEY UPDATE`;
}

export async function lockPurchaseOrder(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "purchase_orders" WHERE "id" = ${id}::uuid FOR NO KEY UPDATE`;
}
