import { Prisma, type PrismaClient } from "@prisma/client";
import { decryptSecret, type IntegrationKey } from "./crypto.js";
import { applyDebtPayment, DebtPaymentError } from "./debt-payment.js";
import { emitEvent } from "./events.js";
import {
  sandboxPaymentAdapter,
  waafiPayAdapter,
  type FetchLike,
  type PaymentAdapter,
  type WaafiConfig,
  type WaafiSecrets,
} from "./payment-adapters.js";

export const PAYMENT_MAX_ATTEMPTS = 5;
/** How long a worker owns a request while it talks to the provider. */
const LEASE_MS = 3 * 60_000;

export function retryDelayMs(attempt: number) {
  return Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 30 * 60_000);
}

type AccountRow = { provider: string; config: Prisma.JsonValue; secretCiphertext: string };

export function paymentAdapterFor(account: AccountRow, key: IntegrationKey, fetchImpl: FetchLike): PaymentAdapter {
  if (account.provider === "SANDBOX_PAYMENTS") return sandboxPaymentAdapter();
  if (account.provider === "WAAFIPAY") {
    return waafiPayAdapter(
      account.config as unknown as WaafiConfig,
      decryptSecret<WaafiSecrets>(key, account.secretCiphertext),
      fetchImpl,
    );
  }
  throw new Error(`Not a payment provider: ${account.provider}`);
}

type Deps = { key: IntegrationKey; fetch: FetchLike; now?: () => Date };

/**
 * Sends one payment request to its provider and records the answer.
 * Safe to run from several workers at once: a request is claimed with a
 * conditional update, and the money is booked at most once because the
 * SUCCEEDED transition and the payment happen in one transaction that only
 * a PROCESSING request owned by this attempt can make.
 */
export async function processPaymentRequest(db: PrismaClient, id: string, deps: Deps) {
  const now = deps.now?.() ?? new Date();
  const claimed = await db.paymentRequest.updateMany({
    where: { id, status: "PENDING", nextAttemptAt: { lte: now } },
    data: { status: "PROCESSING", attempts: { increment: 1 }, nextAttemptAt: new Date(now.getTime() + LEASE_MS) },
  });
  if (claimed.count === 0) return null;
  const request = await db.paymentRequest.findUniqueOrThrow({
    where: { id },
    include: {
      account: true,
      business: { select: { name: true } },
      debt: { include: { invoice: { select: { invoiceNumber: true } } } },
    },
  });

  if (request.account.status !== "ACTIVE") {
    return finishFailed(db, request.id, request.businessId, "ACCOUNT_DISABLED", "The payment account is disabled");
  }

  const adapter = paymentAdapterFor(request.account, deps.key, deps.fetch);
  const result = await adapter.charge({
    reference: request.reference,
    amount: request.amount.toFixed(2),
    currency: request.currency,
    method: request.method,
    payerPhone: request.payerPhone,
    description: request.debt
      ? `Invoice ${request.debt.invoice.invoiceNumber}`
      : `${request.business.name} ${request.reference}`,
  });

  if (result.outcome === "SUCCEEDED") {
    return succeed(db, request.id, { transactionId: result.transactionId, code: result.code, userId: null });
  }
  if (result.outcome === "RETRY" && request.attempts < PAYMENT_MAX_ATTEMPTS) {
    return db.paymentRequest.update({
      where: { id: request.id },
      data: {
        status: "PENDING",
        providerCode: result.code,
        lastError: result.message,
        nextAttemptAt: new Date(now.getTime() + retryDelayMs(request.attempts)),
      },
    });
  }
  if (result.outcome === "UNKNOWN") {
    return db.paymentRequest.update({
      where: { id: request.id },
      data: { status: "UNKNOWN", providerCode: result.code, lastError: result.message },
    });
  }
  return finishFailed(db, request.id, request.businessId, result.code, result.message);
}

async function finishFailed(db: PrismaClient, id: string, businessId: string, code: string | null, message: string) {
  return db.$transaction(async (tx) => {
    const row = await tx.paymentRequest.update({
      where: { id },
      data: { status: "FAILED", providerCode: code, lastError: message, completedAt: new Date() },
    });
    await emitEvent(tx, businessId, "payment_request.failed", {
      paymentRequestId: row.id,
      reference: row.reference,
      debtId: row.debtId,
      customerId: row.customerId,
      amount: row.amount.toFixed(2),
      method: row.method,
      code,
      reason: message,
    });
    return row;
  });
}

/**
 * Books the money: the debt payment and the request's SUCCEEDED state in one
 * transaction. Used by the worker on a provider's approval and by a person
 * confirming an UNKNOWN request. If the debt was settled meanwhile, the
 * request still succeeds (the customer did pay) but books nothing and says why.
 *
 * A request made at the till (purpose POS_SALE) books nothing here: the sale it
 * pays for is recorded when the till checks out, and links the request then.
 */
export async function succeed(
  db: PrismaClient,
  id: string,
  args: { transactionId: string | null; code: string | null; userId: string | null },
) {
  return db.$transaction(async (tx) => {
    const locked = await tx.paymentRequest.updateMany({
      where: { id, status: { in: ["PROCESSING", "UNKNOWN"] }, paymentId: null },
      data: { status: "SUCCEEDED", completedAt: new Date() },
    });
    if (locked.count === 0) return tx.paymentRequest.findUniqueOrThrow({ where: { id } });
    const request = await tx.paymentRequest.findUniqueOrThrow({ where: { id } });
    let paymentId: string | null = null;
    let note: string | null = null;
    if (request.purpose === "POS_SALE" || !request.debtId) {
      const row = await tx.paymentRequest.update({
        where: { id },
        data: { providerTransactionId: args.transactionId, providerCode: args.code, resolvedById: args.userId },
      });
      await emitEvent(tx, request.businessId, "payment_request.succeeded", {
        paymentRequestId: row.id,
        reference: row.reference,
        purpose: row.purpose,
        debtId: null,
        customerId: row.customerId,
        paymentId: null,
        amount: row.amount.toFixed(2),
        method: row.method,
        providerTransactionId: args.transactionId,
        booked: false,
      });
      return row;
    }
    const debtId = request.debtId;
    try {
      const applied = await applyDebtPayment(tx, {
        businessId: request.businessId,
        debtId,
        amount: request.amount,
        method: request.method,
        reference: args.transactionId ?? request.reference,
        notes: `Mobile payment ${request.reference}`,
        userId: args.userId ?? request.requestedById,
      });
      paymentId = applied.payment.id;
    } catch (error) {
      if (!(error instanceof DebtPaymentError)) throw error;
      // The customer paid but the debt no longer needs it: flag for a refund.
      note = `Paid, but not booked: ${error.message}. Refund or apply it by hand.`;
    }
    const row = await tx.paymentRequest.update({
      where: { id },
      data: {
        paymentId,
        providerTransactionId: args.transactionId,
        providerCode: args.code,
        lastError: note,
        resolvedById: args.userId,
      },
    });
    await emitEvent(tx, request.businessId, "payment_request.succeeded", {
      paymentRequestId: row.id,
      reference: row.reference,
      debtId: row.debtId,
      customerId: row.customerId,
      paymentId,
      amount: row.amount.toFixed(2),
      method: row.method,
      providerTransactionId: args.transactionId,
      booked: paymentId !== null,
    });
    return row;
  });
}

/** Marks an UNKNOWN request as not paid, after a person checked with the provider. */
export async function markUnknownFailed(db: PrismaClient, id: string, userId: string, reason: string) {
  const changed = await db.paymentRequest.updateMany({
    where: { id, status: "UNKNOWN" },
    data: { status: "PROCESSING", resolvedById: userId },
  });
  if (changed.count === 0) return null;
  const row = await db.paymentRequest.findUniqueOrThrow({ where: { id } });
  return finishFailed(db, id, row.businessId, "MANUAL", reason);
}

/** Requests that are due, oldest first; also frees requests whose worker died mid-call. */
export async function processDuePaymentRequests(db: PrismaClient, deps: Deps & { limit?: number }) {
  const now = deps.now?.() ?? new Date();
  // A request left PROCESSING past its lease was being sent when a worker
  // stopped. Whether the customer paid is unknown, so it needs a person.
  await db.paymentRequest.updateMany({
    where: { status: "PROCESSING", nextAttemptAt: { lt: now } },
    data: { status: "UNKNOWN", lastError: "Interrupted while waiting for the provider" },
  });
  const due = await db.paymentRequest.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: now } },
    select: { id: true },
    orderBy: { nextAttemptAt: "asc" },
    take: deps.limit ?? 20,
  });
  let processed = 0;
  for (const row of due) {
    if (await processPaymentRequest(db, row.id, deps)) processed += 1;
  }
  return { processed };
}
