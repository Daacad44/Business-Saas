import { createDebtPaymentSchema, listDebtsQuerySchema, remindDebtSchema } from "@daljir/validation";
import type { DebtStatus, InvoiceStatus, NotificationChannel } from "@prisma/client";
import { Prisma } from "@prisma/client";
import type { Request, Response } from "express";
import { writeAudit } from "../../lib/audit.js";
import { clientIp } from "../../lib/business-setup.js";
import { AppError, badRequest, conflict, forbidden, notFound } from "../../lib/errors.js";
import { lockInvoice } from "../../lib/locks.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";
import { dispatchNotification, resolveDriver } from "../notifications/service.js";
import { recalculateCustomerBalance } from "./credit.service.js";
import { buildDebtListWhere } from "./debt-query.js";
import { parsePagination, paginationMeta } from "./pagination.js";
import { money, serializeDebt, serializeDebtPayment, serializeInvoice } from "./serialize.js";
import {
  calendarDaysBetweenInTimezone,
  dayBoundsInTimezone,
  dueTodayDebtWhere,
  formatDateInTimezone,
  openOutstandingDebtWhere,
  overdueDebtWhere,
  resolveBusinessTimezone,
} from "./timezone.js";

function assertTenant(req: Request) {
  if (!req.tenant || !req.auth) {
    throw forbidden();
  }
  return { tenant: req.tenant, auth: req.auth };
}

function toDecimal(value: Prisma.Decimal | string | number) {
  return value instanceof Prisma.Decimal ? value : new Prisma.Decimal(value);
}

export async function listDebts(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const pagination = parsePagination(req);
  const { status } = listDebtsQuerySchema.parse(req.query);
  const customerId = typeof req.query.customerId === "string" ? req.query.customerId : undefined;
  const overdueOnly = req.query.overdueOnly === "true";
  const dueDateFrom = typeof req.query.dueDateFrom === "string" ? new Date(req.query.dueDateFrom) : undefined;
  const dueDateTo = typeof req.query.dueDateTo === "string" ? new Date(req.query.dueDateTo) : undefined;

  const where = await buildDebtListWhere({
    businessId: tenant.businessId,
    customerId,
    status,
    overdueOnly,
    dueDateFrom,
    dueDateTo,
  });

  const [debts, total] = await Promise.all([
    prisma.customerDebt.findMany({
      where,
      orderBy: { dueDate: "asc" },
      skip: pagination.skip,
      take: pagination.take,
    }),
    prisma.customerDebt.count({ where }),
  ]);

  return sendData(res, debts.map(serializeDebt), 200, paginationMeta(pagination, total));
}

/**
 * Overdue is the canonical `overdueDebtWhere` predicate (outstanding
 * balance + dueDate before the start of today in `Business.timezone`).
 * Stored `DebtStatus.OVERDUE` is never written and is never queried.
 */
export async function listOverdueDebts(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const timezone = await resolveBusinessTimezone(tenant.businessId);

  const debts = await prisma.customerDebt.findMany({
    where: {
      businessId: tenant.businessId,
      ...overdueDebtWhere(new Date(), timezone),
    },
    orderBy: { dueDate: "asc" },
  });
  return sendData(res, debts.map(serializeDebt));
}

/**
 * "Today" is computed as the business's own calendar day (`Business.timezone`,
 * see `timezone.ts`), NOT the API server process's local time or UTC. A
 * debt due at 23:59 in Mogadishu must be classified as due today even if
 * the server's own clock (typically UTC) has already rolled past midnight.
 */
export async function listDueTodayDebts(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const timezone = await resolveBusinessTimezone(tenant.businessId);

  const debts = await prisma.customerDebt.findMany({
    where: {
      businessId: tenant.businessId,
      ...dueTodayDebtWhere(new Date(), timezone),
    },
    orderBy: { dueDate: "asc" },
  });
  return sendData(res, debts.map(serializeDebt));
}

/**
 * Bucketing uses the same business-timezone calendar-day boundary as
 * `listDueTodayDebts` (`calendarDaysBetweenInTimezone`), not a raw
 * millisecond division of `asOf - dueDate`. A raw division anchors "how
 * many days overdue" to the exact instant `asOf` was captured rather than
 * to calendar days, so a debt due at 23:59 today and re-checked at 00:01
 * tomorrow would previously show `daysOverdue = 0` ("current") when it is
 * actually one calendar day overdue. See `timezone.ts` for the full
 * rationale.
 */
export async function getAgingReport(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const customerId = typeof req.query.customerId === "string" ? req.query.customerId : undefined;
  const asOf = typeof req.query.asOf === "string" ? new Date(req.query.asOf) : new Date();
  if (Number.isNaN(asOf.getTime())) {
    throw badRequest("asOf is not a valid date");
  }
  const timezone = await resolveBusinessTimezone(tenant.businessId);

  const debts = await prisma.customerDebt.findMany({
    where: {
      businessId: tenant.businessId,
      ...openOutstandingDebtWhere(),
      ...(customerId ? { customerId } : {}),
    },
    select: { outstandingAmount: true, dueDate: true },
  });

  const buckets = {
    current: { count: 0, total: new Prisma.Decimal(0) },
    "1-30": { count: 0, total: new Prisma.Decimal(0) },
    "31-60": { count: 0, total: new Prisma.Decimal(0) },
    "61-90": { count: 0, total: new Prisma.Decimal(0) },
    "90+": { count: 0, total: new Prisma.Decimal(0) },
  };

  let totalOutstanding = new Prisma.Decimal(0);

  for (const debt of debts) {
    const outstanding = toDecimal(debt.outstandingAmount);
    if (outstanding.lessThanOrEqualTo(0)) {
      continue;
    }
    totalOutstanding = totalOutstanding.plus(outstanding);

    const daysOverdue = calendarDaysBetweenInTimezone(debt.dueDate, asOf, timezone);
    let bucketKey: keyof typeof buckets;
    if (daysOverdue <= 0) {
      bucketKey = "current";
    } else if (daysOverdue <= 30) {
      bucketKey = "1-30";
    } else if (daysOverdue <= 60) {
      bucketKey = "31-60";
    } else if (daysOverdue <= 90) {
      bucketKey = "61-90";
    } else {
      bucketKey = "90+";
    }

    buckets[bucketKey].count += 1;
    buckets[bucketKey].total = buckets[bucketKey].total.plus(outstanding);
  }

  return sendData(res, {
    asOf: asOf.toISOString(),
    buckets: {
      current: { count: buckets.current.count, total: buckets.current.total.toFixed(2) },
      "1-30": { count: buckets["1-30"].count, total: buckets["1-30"].total.toFixed(2) },
      "31-60": { count: buckets["31-60"].count, total: buckets["31-60"].total.toFixed(2) },
      "61-90": { count: buckets["61-90"].count, total: buckets["61-90"].total.toFixed(2) },
      "90+": { count: buckets["90+"].count, total: buckets["90+"].total.toFixed(2) },
    },
    totalOutstanding: totalOutstanding.toFixed(2),
  });
}

export async function getDebt(req: Request, res: Response) {
  const { tenant } = assertTenant(req);
  const debt = await prisma.customerDebt.findFirst({
    where: { id: req.params.id, businessId: tenant.businessId },
    include: {
      payments: { orderBy: { paidAt: "desc" } },
      invoice: true,
      customer: { select: { id: true, fullName: true, phone: true, email: true } },
    },
  });
  if (!debt) {
    throw notFound("Debt not found");
  }

  return sendData(res, {
    ...serializeDebt(debt),
    payments: debt.payments.map(serializeDebtPayment),
    invoice: serializeInvoice(debt.invoice),
    customer: debt.customer,
  });
}

export async function recordDebtPayment(req: Request, res: Response) {
  const { tenant, auth } = assertTenant(req);
  const input = createDebtPaymentSchema.parse(req.body);
  const debtId = req.params.id as string;

  const result = await prisma.$transaction(async (tx) => {
    const debtRef = await tx.customerDebt.findFirst({
      where: { id: debtId, businessId: tenant.businessId },
      select: { invoiceId: true },
    });
    if (!debtRef) {
      throw notFound("Debt not found");
    }
    // Same lock as POST /sales/:id/payment, so the two routes exclude each other.
    await lockInvoice(tx, debtRef.invoiceId);
    const debt = await tx.customerDebt.findUniqueOrThrow({
      where: { id: debtId },
      include: { invoice: true },
    });
    if (debt.status === "PAID" || debt.status === "CANCELLED") {
      throw conflict("This debt is already settled and cannot accept further payments");
    }

    const paymentAmount = toDecimal(input.amount);
    const outstanding = toDecimal(debt.outstandingAmount);
    if (paymentAmount.greaterThan(outstanding)) {
      throw conflict(
        `Payment of ${paymentAmount.toFixed(2)} exceeds the outstanding balance of ${outstanding.toFixed(2)}`,
      );
    }

    const newAmountPaid = toDecimal(debt.amountPaid).plus(paymentAmount);
    const newOutstanding = toDecimal(debt.principalAmount).minus(newAmountPaid);
    const newDebtStatus: DebtStatus = newOutstanding.lessThanOrEqualTo(0) ? "PAID" : "PARTIALLY_PAID";

    const debtPayment = await tx.debtPayment.create({
      data: {
        businessId: tenant.businessId,
        debtId: debt.id,
        amount: paymentAmount,
        method: input.method,
        reference: input.reference,
        notes: input.notes,
        collectedById: auth.userId,
        paidAt: input.paidAt ?? new Date(),
      },
    });

    const updatedDebt = await tx.customerDebt.update({
      where: { id: debt.id },
      data: {
        amountPaid: newAmountPaid,
        outstandingAmount: newOutstanding.lessThanOrEqualTo(0) ? new Prisma.Decimal(0) : newOutstanding,
        status: newDebtStatus,
      },
    });

    const invoiceNewAmountPaid = toDecimal(debt.invoice.amountPaid).plus(paymentAmount);
    const invoiceNewAmountDue = toDecimal(debt.invoice.amountDue).minus(paymentAmount);
    const invoiceFullyPaid = invoiceNewAmountDue.lessThanOrEqualTo(0);
    const invoiceStatus: InvoiceStatus = invoiceFullyPaid ? "PAID" : "PARTIALLY_PAID";

    const updatedInvoice = await tx.invoice.update({
      where: { id: debt.invoiceId },
      data: {
        amountPaid: invoiceNewAmountPaid,
        amountDue: invoiceFullyPaid ? new Prisma.Decimal(0) : invoiceNewAmountDue,
        status: invoiceStatus,
        paidAt: invoiceFullyPaid ? new Date() : debt.invoice.paidAt,
      },
    });

    const payment = await tx.payment.create({
      data: {
        businessId: tenant.businessId,
        invoiceId: debt.invoiceId,
        customerId: debt.customerId,
        method: input.method,
        amount: paymentAmount,
        status: "COMPLETED",
        reference: input.reference,
        receivedById: auth.userId,
        paidAt: input.paidAt ?? new Date(),
        notes: input.notes,
      },
    });

    await tx.paymentAllocation.create({
      data: {
        businessId: tenant.businessId,
        paymentId: payment.id,
        invoiceId: debt.invoiceId,
        debtId: debt.id,
        amount: paymentAmount,
      },
    });

    const balance = await recalculateCustomerBalance(tx, {
      businessId: tenant.businessId,
      customerId: debt.customerId,
    });

    await writeAudit(
      {
        businessId: tenant.businessId,
        userId: auth.userId,
        action: "debt.payment_collected",
        entityType: "CustomerDebt",
        entityId: debt.id,
        metadata: {
          amount: money(paymentAmount),
          newOutstanding: money(updatedDebt.outstandingAmount),
          newStatus: newDebtStatus,
        },
        ipAddress: clientIp(req.ip),
      },
      tx,
    );

    return { debtPayment, debt: updatedDebt, invoice: updatedInvoice, currentBalance: balance.currentBalance };
  });

  return sendData(
    res,
    {
      payment: serializeDebtPayment(result.debtPayment),
      debt: serializeDebt(result.debt),
      invoice: serializeInvoice(result.invoice),
      customerCurrentBalance: result.currentBalance,
    },
    201,
  );
}

export async function remindDebt(req: Request, res: Response) {
  const { tenant, auth } = assertTenant(req);
  const input = remindDebtSchema.parse(req.body);
  const debtId = req.params.id as string;

  const debt = await prisma.customerDebt.findFirst({
    where: { id: debtId, businessId: tenant.businessId },
  });
  if (!debt) {
    throw notFound("Debt not found");
  }
  if (toDecimal(debt.outstandingAmount).lessThanOrEqualTo(0)) {
    throw conflict("This debt has no outstanding balance to remind about");
  }

  const [customer, timezone] = await Promise.all([
    prisma.customer.findFirstOrThrow({
      where: { id: debt.customerId, businessId: tenant.businessId },
      select: { phone: true, email: true },
    }),
    resolveBusinessTimezone(tenant.businessId),
  ]);
  const channel = input.channel ?? pickReminderChannel(customer);
  const recipient = recipientFor(channel, customer);
  if (!recipient) {
    throw conflict(channel === "EMAIL" ? "This customer has no email address" : "This customer has no phone number");
  }

  const title = `Debt Reminder — ${debt.id}`;
  const { start: today } = dayBoundsInTimezone(new Date(), timezone);
  const existing = await prisma.notification.findFirst({
    where: {
      businessId: tenant.businessId,
      customerId: debt.customerId,
      title,
      createdAt: { gte: today },
      status: { not: "FAILED" },
    },
  });
  if (existing) {
    return sendData(res, {
      debtId: debt.id,
      notificationId: existing.id,
      duplicated: true,
      channel: existing.channel,
      delivered: false,
    });
  }

  // Claim before sending: of two simultaneous clicks only one matches the old counter.
  const claimed = await prisma.customerDebt.updateMany({
    where: { id: debt.id, remindersSent: debt.remindersSent },
    data: { remindersSent: { increment: 1 }, lastReminderAt: new Date() },
  });
  if (claimed.count === 0) {
    throw conflict("A reminder for this debt is already being sent");
  }

  const body =
    input.message ??
    `Reminder: an outstanding balance of ${money(debt.outstandingAmount)} is due on ${formatDateInTimezone(debt.dueDate, timezone)}.`;

  const sent = await dispatchNotification({
    businessId: tenant.businessId,
    customerId: debt.customerId,
    channel,
    to: recipient,
    title,
    subject: "Payment reminder",
    content: body,
  });

  if (sent.status === "FAILED") {
    await prisma.customerDebt.update({
      where: { id: debt.id },
      data: { remindersSent: { decrement: 1 }, lastReminderAt: debt.lastReminderAt },
    });
    throw new AppError(
      502,
      "DELIVERY_FAILED",
      "The reminder could not be delivered. Check the message provider settings.",
    );
  }

  // The no-op driver only records the message; nothing leaves the system.
  const delivered = sent.provider !== "noop";
  await writeAudit({
    businessId: tenant.businessId,
    userId: auth.userId,
    action: "debt.reminder_sent",
    entityType: "CustomerDebt",
    entityId: debt.id,
    metadata: { channel, delivered },
    ipAddress: clientIp(req.ip),
  });

  return sendData(
    res,
    { debtId: debt.id, notificationId: sent.notificationId, duplicated: false, channel, delivered },
    201,
  );
}

type Contact = { phone: string | null; email: string | null };

function recipientFor(channel: NotificationChannel, contact: Contact): string | null {
  if (channel === "IN_APP") return "in-app";
  return channel === "EMAIL" ? contact.email : contact.phone;
}

/** The first channel that has a configured provider AND an address for this customer; otherwise record it in-app. */
function pickReminderChannel(contact: Contact): NotificationChannel {
  const preferred: NotificationChannel[] = ["WHATSAPP", "SMS", "EMAIL"];
  return (
    preferred.find((channel) => resolveDriver(channel).provider !== "noop" && recipientFor(channel, contact)) ??
    "IN_APP"
  );
}
