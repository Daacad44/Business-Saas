import { processPaymentRequest } from "@daljir/database";
import type { PosMobileChargeInput } from "@daljir/validation";
import { Prisma } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { AppError, conflict, notFound } from "../../../lib/errors.js";
import { integrationKey } from "../../../lib/integrations.js";
import { logger } from "../../../lib/logger.js";
import { prisma } from "../../../lib/prisma.js";
import { paymentRequestInclude } from "../../integrations/application/payment-requests-service.js";
import * as repo from "../infrastructure/pos-repository.js";
import type { PosActor } from "./session-service.js";

/**
 * Mobile money at the till (ADR-0018). The cashier enters the customer's number; the
 * worker sends a payment prompt through the business's payment provider (WaafiPay covers
 * EVC Plus, ZAAD and Sahal) and the customer approves it with their PIN. The till polls
 * the request, and once it is paid the checkout names it in its tender. The sale is
 * recorded only at checkout, so nothing is booked twice and a paid request that never
 * became a sale stays visible on the Mobile payments page.
 */

/** Whether this business can send prompts at all, so the till only offers what works. */
export async function mobileMoneyStatus(businessId: string) {
  const account = await prisma.integrationAccount.findFirst({
    where: { businessId, kind: "PAYMENT", status: "ACTIVE" },
    orderBy: { provider: "asc" },
    select: { provider: true },
  });
  return { available: Boolean(account), provider: account?.provider ?? null };
}

export async function createMobileCharge(actor: PosActor, input: PosMobileChargeInput) {
  return prisma.$transaction(async (tx) => {
    const session = await repo.lockOpenSession(tx, {
      businessId: actor.businessId,
      sessionId: input.sessionId,
      userId: actor.userId,
      canManage: false,
    });
    // One customer at a time per till, so nobody is prompted twice by mistake.
    const sending = await tx.paymentRequest.findFirst({
      where: { sessionId: session.id, status: { in: ["PENDING", "PROCESSING"] } },
      select: { reference: true },
    });
    if (sending) {
      throw new AppError(
        409,
        "MOBILE_CHARGE_IN_PROGRESS",
        `Payment ${sending.reference} is still waiting for the customer. Wait for it or cancel it first.`,
      );
    }
    if (input.customerId) {
      const customer = await tx.customer.findFirst({
        where: { id: input.customerId, businessId: actor.businessId },
        select: { id: true },
      });
      if (!customer) throw notFound("Customer not found");
    }
    const account = await tx.integrationAccount.findFirst({
      where: { businessId: actor.businessId, kind: "PAYMENT", status: "ACTIVE" },
      orderBy: { provider: "asc" },
    });
    if (!account) {
      throw new AppError(409, "MOBILE_MONEY_NOT_CONNECTED", "Connect WaafiPay in Integrations to take mobile payments");
    }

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
        purpose: "POS_SALE",
        sessionId: session.id,
        customerId: input.customerId ?? null,
        reference: `PR-${String(count + 1).padStart(6, "0")}`,
        amount: new Prisma.Decimal(input.amount),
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
          purpose: "POS_SALE",
          amount: created.amount.toFixed(2),
          method: input.method,
          provider: account.provider,
          sessionId: session.id,
        },
        ipAddress: actor.ipAddress,
      },
      tx,
    );
    return created;
  });
}

/**
 * Sends the prompt straight away instead of waiting for the worker's next tick, since a
 * customer is standing at the till. The worker claims requests the same way, so whichever
 * gets there first sends it and the other skips it; a failure here leaves it to the worker.
 */
export function sendMobileChargeNow(id: string) {
  let key;
  try {
    key = integrationKey();
  } catch {
    return;
  }
  void processPaymentRequest(prisma, id, { key, fetch }).catch((error: unknown) => {
    logger.error("Sending a till payment failed; the worker will retry", {
      paymentRequestId: id,
      error: error instanceof Error ? error.message : String(error),
    });
  });
}

/** A till request, read by the cashier who made it or anyone who can run tills. */
export async function getMobileCharge(actor: PosActor, id: string) {
  const row = await prisma.paymentRequest.findFirst({
    where: { id, businessId: actor.businessId, purpose: "POS_SALE" },
    include: paymentRequestInclude,
  });
  if (!row) throw notFound("Payment not found");
  return row;
}

/** Withdraws a request the provider has not been sent yet (the customer changed their mind). */
export async function cancelMobileCharge(actor: PosActor, id: string) {
  const row = await getMobileCharge(actor, id);
  const changed = await prisma.paymentRequest.updateMany({
    where: { id: row.id, status: "PENDING" },
    data: { status: "CANCELLED", completedAt: new Date(), resolvedById: actor.userId },
  });
  if (changed.count === 0) {
    throw conflict("The prompt has already gone to the customer's phone, so it can no longer be cancelled");
  }
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "payment_request.cancel",
    entityType: "PaymentRequest",
    entityId: row.id,
    metadata: { reference: row.reference, purpose: "POS_SALE" },
    ipAddress: actor.ipAddress,
  });
  return getMobileCharge(actor, id);
}

type Tender = { method: string; amount: Prisma.Decimal; reference: string | null; paymentRequestId?: string };

/**
 * Checks every tender that names a mobile payment, inside the checkout transaction and
 * before the sale is written: it must be this business's, made at this till, paid, not
 * used by another sale, and for exactly this method and amount. Returns the tenders with
 * the provider's transaction id as their reference.
 */
export async function claimMobileCharges<T extends Tender>(
  tx: Prisma.TransactionClient,
  args: { businessId: string; sessionId: string; tenders: T[] },
): Promise<{ tenders: T[]; ids: string[] }> {
  const ids = args.tenders.flatMap((tender) => (tender.paymentRequestId ? [tender.paymentRequestId] : []));
  if (!ids.length) return { tenders: args.tenders, ids };
  if (new Set(ids).size !== ids.length) {
    throw new AppError(409, "MOBILE_CHARGE_USED", "The same mobile payment is listed twice");
  }
  // Locked so two checkouts cannot both claim one payment.
  await tx.$queryRaw`SELECT "id" FROM "payment_requests" WHERE "id" = ANY(${ids}::uuid[]) FOR UPDATE`;
  const rows = await tx.paymentRequest.findMany({ where: { id: { in: ids }, businessId: args.businessId } });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const tenders = args.tenders.map((tender) => {
    if (!tender.paymentRequestId) return tender;
    const row = byId.get(tender.paymentRequestId);
    if (!row || row.purpose !== "POS_SALE" || row.sessionId !== args.sessionId) {
      throw new AppError(409, "MOBILE_CHARGE_MISMATCH", "This mobile payment was not made at this till");
    }
    if (row.status !== "SUCCEEDED") {
      throw new AppError(409, "MOBILE_CHARGE_NOT_PAID", `Mobile payment ${row.reference} is not paid yet`);
    }
    if (row.saleId) {
      throw new AppError(409, "MOBILE_CHARGE_USED", `Mobile payment ${row.reference} already paid another sale`);
    }
    if (row.method !== tender.method || !row.amount.equals(tender.amount)) {
      throw new AppError(
        409,
        "MOBILE_CHARGE_MISMATCH",
        `Mobile payment ${row.reference} was for ${row.amount.toFixed(2)} by ${row.method}`,
      );
    }
    return { ...tender, reference: row.providerTransactionId ?? row.reference };
  });
  return { tenders, ids };
}

/** After the sale is written: the claimed payments now point at it. */
export async function linkMobileCharges(tx: Prisma.TransactionClient, ids: string[], saleId: string) {
  if (!ids.length) return;
  await tx.paymentRequest.updateMany({ where: { id: { in: ids } }, data: { saleId } });
}
