import type { Prisma } from "@prisma/client";
import { notFound } from "../../../lib/errors.js";

type Db = Prisma.TransactionClient;

export const requestInclude = {
  items: {
    include: { product: { select: { name: true } }, variant: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  },
  warehouse: { select: { name: true } },
  requestedBy: { select: { fullName: true } },
  decidedBy: { select: { fullName: true } },
  purchaseOrder: { select: { orderNumber: true } },
} satisfies Prisma.PurchaseRequestInclude;

export type RequestWithItems = Prisma.PurchaseRequestGetPayload<{ include: typeof requestInclude }>;

export async function lockRequest(db: Db, businessId: string, id: string) {
  await db.$queryRaw`SELECT "id" FROM "purchase_requests" WHERE "id" = ${id}::uuid FOR NO KEY UPDATE`;
  return findRequestOr404(db, businessId, id);
}

export async function findRequestOr404(db: Db, businessId: string, id: string) {
  const request = await db.purchaseRequest.findFirst({ where: { id, businessId }, include: requestInclude });
  if (!request) throw notFound("Purchase request not found");
  return request;
}

export const invoiceInclude = {
  supplier: { select: { name: true } },
  purchase: { select: { purchaseNumber: true } },
} satisfies Prisma.SupplierInvoiceInclude;

export type InvoiceRow = Prisma.SupplierInvoiceGetPayload<{ include: typeof invoiceInclude }>;

export async function findInvoiceOr404(db: Db, businessId: string, id: string) {
  const invoice = await db.supplierInvoice.findFirst({ where: { id, businessId }, include: invoiceInclude });
  if (!invoice) throw notFound("Supplier invoice not found");
  return invoice;
}

export async function lockPurchase(db: Db, id: string) {
  await db.$queryRaw`SELECT "id" FROM "goods_receipts" WHERE "id" = ${id}::uuid FOR NO KEY UPDATE`;
}
