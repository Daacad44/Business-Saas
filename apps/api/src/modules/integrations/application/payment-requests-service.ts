import { markUnknownFailed, Prisma, succeed } from "@daljir/database";
import type { CreatePaymentRequestInput, ResolvePaymentRequestInput } from "@daljir/validation";
import { writeAudit } from "../../../lib/audit.js";
import { badRequest, conflict, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import type { IntegrationActor } from "./accounts-service.js";

export const paymentRequestInclude = {
  account: { select: { provider: true } },
  customer: { select: { fullName: true } },
  debt: { select: { invoice: { select: { invoiceNumber: true } } } },
  sale: { select: { saleNumber: true } },
} satisfies Prisma.PaymentRequestInclude;

export type PaymentRequestRow = Prisma.PaymentRequestGetPayload<{ include: typeof paymentRequestInclude }>;

const ACTIVE = ["PENDING", "PROCESSING", "UNKNOWN"] as const;

/**
 * Asks a customer to pay a debt from their mobile wallet. The worker sends
 * it to the provider. Only one request per debt can be open at a time, so a
 * customer is never prompted twice for the same money.
 */
export async function createPaymentRequest(actor: IntegrationActor, input: CreatePaymentRequestInput) {
  return prisma.$transaction(async (tx) => {
    const debt = await tx.customerDebt.findFirst({
      where: { id: input.debtId, businessId: actor.businessId },
      include: { invoice: { select: { invoiceNumber: true } } },
    });
    if (!debt) throw notFound("Debt not found");
    // Serialise requests for the same debt.
    await tx.$queryRaw`SELECT "id" FROM "customer_debts" WHERE "id" = ${debt.id}::uuid FOR NO KEY UPDATE`;
    if (debt.status === "PAID" || debt.status === "CANCELLED") throw conflict("This debt is already settled");
    const open = await tx.paymentRequest.findFirst({
      where: { debtId: debt.id, status: { in: [...ACTIVE] } },
      select: { reference: true, status: true },
    });
    if (open) throw conflict(`Payment request ${open.reference} for this debt is still ${open.status.toLowerCase()}`);

    const amount = input.amount === undefined ? debt.outstandingAmount : new Prisma.Decimal(input.amount);
    if (amount.lte(0)) throw badRequest("Nothing is owed on this debt");
    if (amount.gt(debt.outstandingAmount)) {
      throw conflict(`The amount is more than the ${debt.outstandingAmount.toFixed(2)} still owed`);
    }

    const account = input.accountId
      ? await tx.integrationAccount.findFirst({ where: { id: input.accountId, businessId: actor.businessId } })
      : // A real provider before the sandbox.
        await tx.integrationAccount.findFirst({
          where: { businessId: actor.businessId, kind: "PAYMENT", status: "ACTIVE" },
          orderBy: { provider: "asc" },
        });
    if (!account || account.kind !== "PAYMENT") throw conflict("Connect a payment provider first");
    if (account.status !== "ACTIVE") throw conflict("This payment account is disabled");

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`seq:PR:${actor.businessId}`}))`;
    const count = await tx.paymentRequest.count({ where: { businessId: actor.businessId } });
    const business = await tx.business.findUniqueOrThrow({
      where: { id: actor.businessId },
      select: { currency: true },
    });
    const created = await tx.paymentRequest.create({
      data: {
        businessId: actor.businessId,
        accountId: account.id,
        debtId: debt.id,
        customerId: debt.customerId,
        reference: `PR-${String(count + 1).padStart(6, "0")}`,
        amount,
        currency: business.currency,
        method: input.method,
        payerPhone: input.payerPhone,
        requestedById: actor.userId,
      },
      include: paymentRequestInclude,
    });
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "payment_request.create",
        entityType: "PaymentRequest",
        entityId: created.id,
        metadata: {
          reference: created.reference,
          amount: amount.toFixed(2),
          method: input.method,
          provider: account.provider,
          invoiceNumber: debt.invoice.invoiceNumber,
        },
        ipAddress: actor.ipAddress,
      },
      tx,
    );
    return created;
  });
}

export async function listPaymentRequests(
  actor: IntegrationActor,
  query: { status?: PaymentRequestRow["status"]; debtId?: string; page: number; pageSize: number },
) {
  const where: Prisma.PaymentRequestWhereInput = {
    businessId: actor.businessId,
    ...(query.status ? { status: query.status } : {}),
    ...(query.debtId ? { debtId: query.debtId } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.paymentRequest.findMany({
      where,
      include: paymentRequestInclude,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.paymentRequest.count({ where }),
  ]);
  return { rows, total };
}

export async function getPaymentRequest(actor: IntegrationActor, id: string) {
  const row = await prisma.paymentRequest.findFirst({
    where: { id, businessId: actor.businessId },
    include: paymentRequestInclude,
  });
  if (!row) throw notFound("Payment request not found");
  return row;
}

/** A request not yet sent to the provider can be withdrawn. */
export async function cancelPaymentRequest(actor: IntegrationActor, id: string) {
  const row = await getPaymentRequest(actor, id);
  const changed = await prisma.paymentRequest.updateMany({
    where: { id: row.id, status: "PENDING" },
    data: { status: "CANCELLED", completedAt: new Date(), resolvedById: actor.userId },
  });
  if (changed.count === 0) throw conflict("Only a request that has not been sent can be cancelled");
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "payment_request.cancel",
    entityType: "PaymentRequest",
    entityId: row.id,
    metadata: { reference: row.reference },
    ipAddress: actor.ipAddress,
  });
  return getPaymentRequest(actor, id);
}

/**
 * Settles a request the provider gave no clear answer for, once someone has
 * checked with the provider. Paid books the money exactly once; not paid
 * closes it.
 */
export async function resolvePaymentRequest(actor: IntegrationActor, id: string, input: ResolvePaymentRequestInput) {
  const row = await getPaymentRequest(actor, id);
  if (row.status !== "UNKNOWN") throw conflict("Only a request with no clear answer needs resolving");
  if (input.outcome === "SUCCEEDED") {
    await succeed(prisma, row.id, { transactionId: input.providerTransactionId, code: "MANUAL", userId: actor.userId });
  } else {
    await markUnknownFailed(prisma, row.id, actor.userId, input.reason);
  }
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: `payment_request.resolve_${input.outcome.toLowerCase()}`,
    entityType: "PaymentRequest",
    entityId: row.id,
    metadata: {
      reference: row.reference,
      ...(input.outcome === "SUCCEEDED"
        ? { providerTransactionId: input.providerTransactionId }
        : { reason: input.reason }),
    },
    ipAddress: actor.ipAddress,
  });
  return getPaymentRequest(actor, id);
}
