import type { Prisma } from "@prisma/client";
import { notFound } from "../../../lib/errors.js";

type Db = Prisma.TransactionClient;

export async function findWarehouseOr404(db: Db, businessId: string, id: string) {
  const warehouse = await db.warehouse.findFirst({ where: { id, businessId } });
  if (!warehouse) throw notFound("Warehouse not found");
  return warehouse;
}

const countInclude = {
  warehouse: { select: { id: true, name: true, code: true } },
  items: {
    include: {
      product: { select: { id: true, name: true, sku: true, trackingMethod: true } },
      variant: { select: { id: true, name: true, sku: true } },
      batch: { select: { id: true, batchNumber: true, expiryDate: true } },
    },
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
  },
} satisfies Prisma.StockCountInclude;

export async function findCountOr404(db: Db, businessId: string, id: string) {
  const count = await db.stockCount.findFirst({ where: { id, businessId }, include: countInclude });
  if (!count) throw notFound("Stock count not found");
  return count;
}

export type CountWithItems = Awaited<ReturnType<typeof findCountOr404>>;

export function listCounts(db: Db, businessId: string, where: Prisma.StockCountWhereInput, skip: number, take: number) {
  const filter = { businessId, ...where };
  return Promise.all([
    db.stockCount.count({ where: filter }),
    db.stockCount.findMany({
      where: filter,
      orderBy: { createdAt: "desc" },
      skip,
      take,
      include: { warehouse: { select: { id: true, name: true } }, _count: { select: { items: true } } },
    }),
  ]);
}

/** Row lock on the count, so two "Post" clicks cannot both post it. */
export async function lockCount(db: Db, id: string) {
  await db.$queryRaw`SELECT "id" FROM "stock_counts" WHERE "id" = ${id}::uuid FOR NO KEY UPDATE`;
}

/** Gap-free count numbers per business, serialised by an advisory lock. */
export async function countNumberLock(db: Db, businessId: string) {
  const key = `seq:${businessId}:stock-count`;
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  return db.stockCount.count({ where: { businessId } });
}

export function inStockSerials(
  db: Db,
  line: { businessId: string; warehouseId: string; productId: string; variantId: string | null },
) {
  return db.serialNumber.findMany({
    where: { ...line, status: "IN_STOCK" },
    select: { serialNumber: true },
    orderBy: { serialNumber: "asc" },
  });
}

export async function findReservationOr404(db: Db, businessId: string, id: string) {
  const reservation = await db.inventoryReservation.findFirst({ where: { id, businessId } });
  if (!reservation) throw notFound("Reservation not found");
  return reservation;
}

export async function findLocationOr404(db: Db, businessId: string, id: string) {
  const location = await db.warehouseLocation.findFirst({ where: { id, businessId } });
  if (!location) throw notFound("Location not found");
  return location;
}
