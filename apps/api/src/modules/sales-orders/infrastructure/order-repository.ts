import type { Prisma } from "@prisma/client";
import { notFound } from "../../../lib/errors.js";

type Db = Prisma.TransactionClient;

export const orderInclude = {
  items: {
    include: { product: { select: { name: true } }, variant: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  },
  customer: { select: { fullName: true } },
  sale: { select: { id: true } },
} satisfies Prisma.SalesOrderInclude;

export type OrderWithItems = Prisma.SalesOrderGetPayload<{ include: typeof orderInclude }>;

export async function findOrderOr404(db: Db, businessId: string, id: string) {
  const order = await db.salesOrder.findFirst({ where: { id, businessId }, include: orderInclude });
  if (!order) throw notFound("Sales order not found");
  return order;
}

/** Locks the order row so two people cannot confirm, cancel or fulfil it at once. */
export async function lockOrder(db: Db, businessId: string, id: string) {
  await db.$queryRaw`SELECT "id" FROM "sales_orders" WHERE "id" = ${id}::uuid FOR NO KEY UPDATE`;
  return findOrderOr404(db, businessId, id);
}
