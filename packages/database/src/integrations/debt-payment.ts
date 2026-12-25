import { Prisma, type PaymentMethod } from "@prisma/client";
import { emitEvent } from "./events.js";

export class DebtPaymentError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "SETTLED" | "EXCEEDS_OUTSTANDING",
    message: string,
  ) {
    super(message);
  }
}

const dec = (value: Prisma.Decimal | string | number | null | undefined) => new Prisma.Decimal(value ?? 0);

export type ApplyDebtPaymentInput = {
  businessId: string;
  debtId: string;
  amount: Prisma.Decimal;
  method: PaymentMethod;
  reference?: string | null;
  notes?: string | null;
  paidAt?: Date;
  /** Who collected it; null when the money came in through a provider on its own. */
  userId: string | null;
};

/**
 * Records money received against a customer's debt: the debt, its invoice,
 * a completed Payment with its allocation, and the customer's balance.
 * The single implementation behind "collect payment" and provider payments.
 * Call inside a transaction.
 */
export async function applyDebtPayment(tx: Prisma.TransactionClient, input: ApplyDebtPaymentInput) {
  const ref = await tx.customerDebt.findFirst({
    where: { id: input.debtId, businessId: input.businessId },
    select: { invoiceId: true },
  });
  if (!ref) throw new DebtPaymentError("NOT_FOUND", "Debt not found");
  // The same lock as POST /sales/:id/payment, so the two exclude each other.
  await tx.$queryRaw`SELECT "id" FROM "sales_invoices" WHERE "id" = ${ref.invoiceId}::uuid FOR NO KEY UPDATE`;
  const debt = await tx.customerDebt.findUniqueOrThrow({ where: { id: input.debtId }, include: { invoice: true } });
  if (debt.status === "PAID" || debt.status === "CANCELLED") {
    throw new DebtPaymentError("SETTLED", "This debt is already settled and cannot accept further payments");
  }
  const amount = dec(input.amount);
  const outstanding = dec(debt.outstandingAmount);
  if (amount.greaterThan(outstanding)) {
    throw new DebtPaymentError(
      "EXCEEDS_OUTSTANDING",
      `Payment of ${amount.toFixed(2)} exceeds the outstanding balance of ${outstanding.toFixed(2)}`,
    );
  }
  const paidAt = input.paidAt ?? new Date();

  const newAmountPaid = dec(debt.amountPaid).plus(amount);
  const newOutstanding = dec(debt.principalAmount).minus(newAmountPaid);
  const settled = newOutstanding.lessThanOrEqualTo(0);
  const debtPayment = await tx.debtPayment.create({
    data: {
      businessId: input.businessId,
      debtId: debt.id,
      amount,
      method: input.method,
      reference: input.reference,
      notes: input.notes,
      collectedById: input.userId,
      paidAt,
    },
  });
  const updatedDebt = await tx.customerDebt.update({
    where: { id: debt.id },
    data: {
      amountPaid: newAmountPaid,
      outstandingAmount: settled ? new Prisma.Decimal(0) : newOutstanding,
      status: settled ? "PAID" : "PARTIALLY_PAID",
    },
  });

  const invoiceDue = dec(debt.invoice.amountDue).minus(amount);
  const invoicePaid = invoiceDue.lessThanOrEqualTo(0);
  const updatedInvoice = await tx.invoice.update({
    where: { id: debt.invoiceId },
    data: {
      amountPaid: dec(debt.invoice.amountPaid).plus(amount),
      amountDue: invoicePaid ? new Prisma.Decimal(0) : invoiceDue,
      status: invoicePaid ? "PAID" : "PARTIALLY_PAID",
      paidAt: invoicePaid ? new Date() : debt.invoice.paidAt,
    },
  });

  const payment = await tx.payment.create({
    data: {
      businessId: input.businessId,
      invoiceId: debt.invoiceId,
      customerId: debt.customerId,
      method: input.method,
      amount,
      status: "COMPLETED",
      reference: input.reference,
      receivedById: input.userId,
      paidAt,
      notes: input.notes,
    },
  });
  await tx.paymentAllocation.create({
    data: { businessId: input.businessId, paymentId: payment.id, invoiceId: debt.invoiceId, debtId: debt.id, amount },
  });

  // The customer's balance is the sum of their open debts. Lock first so a
  // concurrent payment on another debt is not lost.
  await tx.$queryRaw`SELECT "id" FROM "customers" WHERE "id" = ${debt.customerId}::uuid FOR NO KEY UPDATE`;
  const open = await tx.customerDebt.findMany({
    where: { businessId: input.businessId, customerId: debt.customerId, status: { not: "CANCELLED" } },
    select: { outstandingAmount: true },
  });
  const balance = open.reduce((sum, row) => sum.plus(dec(row.outstandingAmount)), new Prisma.Decimal(0));
  await tx.customer.update({ where: { id: debt.customerId }, data: { currentBalance: balance } });

  await emitEvent(tx, input.businessId, "payment.received", {
    paymentId: payment.id,
    invoiceId: debt.invoiceId,
    invoiceNumber: debt.invoice.invoiceNumber,
    debtId: debt.id,
    customerId: debt.customerId,
    amount: amount.toFixed(2),
    method: input.method,
    reference: input.reference ?? null,
    debtOutstanding: updatedDebt.outstandingAmount.toFixed(2),
    paidAt: paidAt.toISOString(),
  });

  return { debtPayment, debt: updatedDebt, invoice: updatedInvoice, payment, currentBalance: balance.toFixed(2) };
}
