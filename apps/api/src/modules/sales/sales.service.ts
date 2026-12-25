import { createSaleSchema } from "@daljir/validation";
import { Prisma, type SaleType } from "@prisma/client";
import type { Request, Response } from "express";
import { clientIp } from "../../lib/business-setup.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";
import { canOverrideDiscount, recordSale } from "./application/sale-recorder.js";
import { assertTenant, findSaleOr404 } from "./helpers.js";
import { parsePagination, paginationMeta } from "./pagination.js";
import { serializeDebt, serializeInvoice, serializePayment, serializeSale } from "./serialize.js";

/**
 * DECIMAL PRECISION APPROACH:
 * All money/quantity math uses `Prisma.Decimal`. Client-supplied numbers
 * (validated by `createSaleSchema`, which only guarantees they are finite
 * JS numbers) are converted to `Decimal` immediately and never used in raw
 * floating point arithmetic. Server-computed values (subtotal, discount,
 * tax, total) are Decimals throughout the transaction and only rendered to
 * `.toFixed(2)` strings at the JSON boundary via `serialize.ts`.
 *
 * PRICE INTEGRITY: `createSaleSchema` has no manual price-override flag, so
 * unit prices are NEVER taken from the client. Every line's `unitPrice` is
 * recomputed from the tenant's own `Product`/`ProductVariant` record inside
 * the transaction. The client-supplied `unitPrice`/`taxAmount` are ignored
 * for computation (schema still validates their shape so malformed payloads
 * are rejected, but the values are not trusted). Per-line `discountAmount`
 * is treated as a legitimate cashier-applied discount and is clamped to the
 * line subtotal so it can never make a line negative.
 *
 * ROUNDING: every line amount is rounded to the cent BEFORE it is summed, so
 * the sale total always equals the sum of the lines printed on the receipt
 * and the invoice/debt can be settled to exactly 0.00.
 */

export async function createSale(req: Request, res: Response) {
  const { tenant, auth } = assertTenant(req);
  const input = createSaleSchema.parse(req.body);

  // Back office keeps its pre-Phase-4 contract: client unit prices are ignored,
  // CASH is paid in full in cash, CREDIT goes on the customer's account.
  const result = await prisma.$transaction((tx) =>
    recordSale(
      tx,
      {
        businessId: tenant.businessId,
        userId: auth.userId,
        ipAddress: clientIp(req.ip),
        canOverrideDiscount: canOverrideDiscount(tenant.permissions),
      },
      {
        channel: "BACK_OFFICE",
        branchId: input.branchId,
        warehouseId: input.warehouseId,
        customerId: input.customerId,
        items: input.items.map((item) => ({
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
          discountAmount: item.discountAmount,
          discountPercent: item.discountPercent,
          batches: item.batches,
          serials: item.serials,
        })),
        discountAmount: input.discountAmount,
        notes: input.notes,
        dueDate: input.dueDate,
        settle: { mode: "legacy", type: input.type as SaleType },
        priceCheck: "ignore",
      },
    ),
  );

  return sendData(
    res,
    {
      ...serializeSale({ ...result.sale, items: result.items }),
      invoice: serializeInvoice(result.invoice),
      payment: result.payments[0] ? serializePayment(result.payments[0]) : null,
      debt: result.debt ? serializeDebt(result.debt) : null,
      customerBalance: result.customerBalance,
    },
    201,
  );
}

export async function listSales(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const pagination = parsePagination(req);

  const branchId = typeof req.query.branchId === "string" ? req.query.branchId : undefined;
  const warehouseId = typeof req.query.warehouseId === "string" ? req.query.warehouseId : undefined;
  const customerId = typeof req.query.customerId === "string" ? req.query.customerId : undefined;
  const type = typeof req.query.type === "string" ? (req.query.type as SaleType) : undefined;
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const dateFrom = typeof req.query.dateFrom === "string" ? new Date(req.query.dateFrom) : undefined;
  const dateTo = typeof req.query.dateTo === "string" ? new Date(req.query.dateTo) : undefined;
  const sortBy = typeof req.query.sortBy === "string" ? req.query.sortBy : "soldAt";
  const sortOrder = req.query.sortOrder === "asc" ? "asc" : "desc";

  const allowedSort = new Set(["soldAt", "createdAt", "totalAmount", "saleNumber"]);
  const orderBy = allowedSort.has(sortBy) ? { [sortBy]: sortOrder } : { soldAt: "desc" as const };

  const where: Prisma.SaleWhereInput = {
    businessId: tenant.businessId,
    ...(branchId ? { branchId } : {}),
    // Members limited to some branches see only those branches' sales.
    ...(tenant.scope ? { AND: [{ branchId: { in: tenant.scope.branchIds } }] } : {}),
    ...(warehouseId ? { warehouseId } : {}),
    ...(customerId ? { customerId } : {}),
    ...(type ? { type } : {}),
    ...(status ? { status: status as Prisma.EnumSaleStatusFilter["equals"] } : {}),
    ...(search ? { saleNumber: { contains: search, mode: "insensitive" } } : {}),
    ...(dateFrom || dateTo
      ? {
          soldAt: {
            ...(dateFrom ? { gte: dateFrom } : {}),
            ...(dateTo ? { lte: dateTo } : {}),
          },
        }
      : {}),
  };

  const [sales, total] = await Promise.all([
    prisma.sale.findMany({ where, orderBy, skip: pagination.skip, take: pagination.take }),
    prisma.sale.count({ where }),
  ]);

  return sendData(
    res,
    sales.map((sale) => serializeSale(sale)),
    200,
    paginationMeta(pagination, total),
  );
}

export async function getSale(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const sale = await findSaleOr404(prisma, tenant.businessId, req.params.id as string);

  const [items, invoice] = await Promise.all([
    prisma.saleItem.findMany({ where: { businessId: tenant.businessId, saleId: sale.id } }),
    prisma.invoice.findFirst({ where: { businessId: tenant.businessId, saleId: sale.id } }),
  ]);

  let payments: Awaited<ReturnType<typeof prisma.payment.findMany>> = [];
  let debt: Awaited<ReturnType<typeof prisma.customerDebt.findFirst>> = null;
  if (invoice) {
    [payments, debt] = await Promise.all([
      prisma.payment.findMany({ where: { businessId: tenant.businessId, invoiceId: invoice.id } }),
      prisma.customerDebt.findFirst({ where: { businessId: tenant.businessId, invoiceId: invoice.id } }),
    ]);
  }

  return sendData(res, {
    ...serializeSale({ ...sale, items }),
    invoice: invoice ? serializeInvoice(invoice) : null,
    payments: payments.map(serializePayment),
    debt: debt ? serializeDebt(debt) : null,
  });
}

export { BUNDLE_SALE_REFERENCE } from "./application/sale-recorder.js";
