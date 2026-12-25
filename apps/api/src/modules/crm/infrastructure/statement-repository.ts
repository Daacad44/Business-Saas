import { Prisma } from "@prisma/client";
import { notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import type { StatementEntry } from "../domain/statement.js";

const ZERO = new Prisma.Decimal(0);

/**
 * Every document and payment that moved a customer's account, before `end`.
 * Sales count at their original total (returns are their own lines, since a
 * return lowers the invoice in place); payments are found through the
 * invoice, so debt collections are included.
 */
export async function customerEntries(businessId: string, customerId: string, end: Date): Promise<StatementEntry[]> {
  const [sales, returns, payments] = await Promise.all([
    prisma.sale.findMany({
      where: { businessId, customerId, status: "COMPLETED", soldAt: { lt: end } },
      select: { soldAt: true, saleNumber: true, totalAmount: true, invoice: { select: { invoiceNumber: true } } },
    }),
    prisma.salesReturn.findMany({
      where: { businessId, customerId, status: "COMPLETED", returnedAt: { lt: end } },
      select: { returnedAt: true, returnNumber: true, totalAmount: true, sale: { select: { saleNumber: true } } },
    }),
    prisma.payment.findMany({
      where: { businessId, status: "COMPLETED", paidAt: { lt: end }, invoice: { customerId } },
      select: {
        paidAt: true,
        kind: true,
        method: true,
        amount: true,
        reference: true,
        invoice: { select: { invoiceNumber: true } },
      },
    }),
  ]);
  return [
    ...sales.map((sale) => ({
      date: sale.soldAt,
      type: "SALE" as const,
      reference: sale.invoice?.invoiceNumber ?? sale.saleNumber,
      description: sale.saleNumber,
      debit: sale.totalAmount,
      credit: ZERO,
    })),
    ...returns.map((row) => ({
      date: row.returnedAt,
      type: "RETURN" as const,
      reference: row.returnNumber,
      description: row.sale.saleNumber,
      debit: ZERO,
      credit: row.totalAmount,
    })),
    ...payments.map((payment) =>
      payment.kind === "REFUND"
        ? {
            date: payment.paidAt,
            type: "REFUND" as const,
            reference: payment.invoice?.invoiceNumber ?? "",
            description: payment.method,
            debit: payment.amount,
            credit: ZERO,
          }
        : {
            date: payment.paidAt,
            type: "PAYMENT" as const,
            reference: payment.reference ?? payment.invoice?.invoiceNumber ?? "",
            description: payment.method,
            debit: ZERO,
            credit: payment.amount,
          },
    ),
  ];
}

/**
 * Every receipt, return and payment on a supplier's account, before `end`.
 * A receipt counts at what was received plus any billed difference a manager
 * approved; returns and payments lower it.
 */
export async function supplierEntries(businessId: string, supplierId: string, end: Date): Promise<StatementEntry[]> {
  const [purchases, returns, payments] = await Promise.all([
    prisma.purchase.findMany({
      where: { businessId, supplierId, status: { not: "CANCELLED" }, receivedAt: { lt: end } },
      select: {
        receivedAt: true,
        purchaseNumber: true,
        taxAmount: true,
        items: { select: { totalCost: true } },
        supplierInvoice: { select: { invoiceNumber: true, status: true, variance: true } },
      },
    }),
    prisma.purchaseReturn.findMany({
      where: { businessId, supplierId, status: "COMPLETED", returnedAt: { lt: end } },
      select: {
        returnedAt: true,
        returnNumber: true,
        totalAmount: true,
        purchase: { select: { purchaseNumber: true } },
      },
    }),
    prisma.supplierPayment.findMany({
      where: { businessId, supplierId, paidAt: { lt: end } },
      select: {
        paidAt: true,
        amount: true,
        method: true,
        reference: true,
        purchase: { select: { purchaseNumber: true } },
      },
    }),
  ]);
  return [
    ...purchases.map((purchase) => {
      const received = purchase.items.reduce((sum, item) => sum.plus(item.totalCost), ZERO).plus(purchase.taxAmount);
      const approved = purchase.supplierInvoice?.status === "APPROVED" ? purchase.supplierInvoice.variance : ZERO;
      return {
        date: purchase.receivedAt,
        type: "PURCHASE" as const,
        reference: purchase.purchaseNumber,
        description: purchase.supplierInvoice?.invoiceNumber ?? null,
        debit: received.plus(approved),
        credit: ZERO,
      };
    }),
    ...returns.map((row) => ({
      date: row.returnedAt,
      type: "PURCHASE_RETURN" as const,
      reference: row.returnNumber,
      description: row.purchase.purchaseNumber,
      debit: ZERO,
      credit: row.totalAmount,
    })),
    ...payments.map((payment) => ({
      date: payment.paidAt,
      type: "SUPPLIER_PAYMENT" as const,
      reference: payment.reference ?? payment.purchase?.purchaseNumber ?? "",
      description: payment.method,
      debit: ZERO,
      credit: payment.amount,
    })),
  ];
}

export async function findCustomerParty(businessId: string, id: string) {
  const customer = await prisma.customer.findFirst({
    where: { id, businessId },
    select: { id: true, fullName: true, phone: true, email: true, address: true },
  });
  if (!customer) throw notFound("Customer not found");
  return {
    id: customer.id,
    name: customer.fullName,
    phone: customer.phone,
    email: customer.email,
    address: customer.address,
  };
}

export async function findSupplierParty(businessId: string, id: string) {
  const supplier = await prisma.supplier.findFirst({
    where: { id, businessId },
    select: { id: true, name: true, phone: true, email: true, address: true },
  });
  if (!supplier) throw notFound("Supplier not found");
  return supplier;
}
