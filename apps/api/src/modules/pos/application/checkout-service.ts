import type { OfflinePosTransactionInput, PosCheckoutInput, ResolvePosConflictInput } from "@daljir/validation";
import type { PosSyncResult } from "@daljir/types";
import { Prisma, type PosConflictType } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { AppError, conflict, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { tenderFromInput } from "../../currency/domain/currency.js";
import { recordSale, type RecordSaleLine } from "../../sales/application/sale-recorder.js";
import { allowedResolutions, conflictTypeOf } from "../domain/pos-policy.js";
import * as repo from "../infrastructure/pos-repository.js";
import { claimMobileCharges, linkMobileCharges } from "./mobile-charge-service.js";
import { recomputeClosedSession, type PosActor } from "./session-service.js";

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

function saleLines(input: PosCheckoutInput, acceptClientPrices: boolean): RecordSaleLine[] {
  return input.items.map((item) => ({
    productId: item.productId,
    variantId: item.variantId,
    quantity: item.quantity,
    discountAmount: item.discountAmount,
    discountPercent: item.discountPercent,
    batches: item.batches,
    serials: item.serials,
    expectedUnitPrice: item.unitPrice,
    overrideUnitPrice:
      acceptClientPrices && item.unitPrice !== undefined ? new Prisma.Decimal(item.unitPrice) : undefined,
  }));
}

async function existingSale(businessId: string, clientTransactionId: string) {
  return prisma.sale.findFirst({ where: { businessId, clientTransactionId } });
}

/** Everything the till needs after a checkout, read back in one go. */
export async function loadCheckoutResult(businessId: string, saleId: string) {
  const sale = await prisma.sale.findFirstOrThrow({ where: { id: saleId, businessId }, include: { items: true } });
  const [invoice, receipt] = await Promise.all([
    prisma.invoice.findFirst({ where: { businessId, saleId } }),
    prisma.receipt.findFirst({ where: { businessId, saleId } }),
  ]);
  const [payments, debt] = invoice
    ? await Promise.all([
        prisma.payment.findMany({ where: { businessId, invoiceId: invoice.id }, orderBy: { createdAt: "asc" } }),
        prisma.customerDebt.findFirst({ where: { businessId, invoiceId: invoice.id } }),
      ])
    : [[], null];
  return { sale, invoice, receipt, payments, debt };
}

/**
 * A checkout at an online till. The device's clientTransactionId makes it
 * safe to send twice: the second time returns the first sale.
 */
export async function checkout(actor: PosActor, input: PosCheckoutInput) {
  const already = await existingSale(actor.businessId, input.clientTransactionId);
  if (already) return { saleId: already.id, replayed: true };

  try {
    const saleId = await prisma.$transaction(async (tx) => {
      const session = await repo.lockOpenSession(tx, {
        businessId: actor.businessId,
        sessionId: input.sessionId,
        userId: actor.userId,
        canManage: false,
      });
      const claimed = await claimMobileCharges(tx, {
        businessId: actor.businessId,
        sessionId: session.id,
        tenders: tenders(input),
      });
      const result = await recordSale(
        tx,
        {
          businessId: actor.businessId,
          userId: actor.userId,
          ipAddress: actor.ipAddress,
          canOverrideDiscount: actor.permissions.includes("pos.discount_override"),
        },
        {
          channel: "POS",
          branchId: session.terminal.branchId,
          warehouseId: session.terminal.warehouseId,
          customerId: input.customerId,
          items: saleLines(input, false),
          discountAmount: input.discountAmount,
          discountPercent: input.discountPercent,
          notes: input.notes,
          dueDate: input.dueDate,
          settle: { mode: "tenders", tenders: settleTenders(claimed.tenders) },
          priceCheck: "enforce",
          sessionId: session.id,
          terminalId: session.terminalId,
          clientTransactionId: input.clientTransactionId,
          withReceipt: true,
        },
      );
      await linkMobileCharges(tx, claimed.ids, result.sale.id);
      return result.sale.id;
    });
    return { saleId, replayed: false };
  } catch (error) {
    if (isUniqueViolation(error)) {
      const sale = await existingSale(actor.businessId, input.clientTransactionId);
      if (sale) return { saleId: sale.id, replayed: true };
    }
    throw error;
  }
}

function tenders(input: PosCheckoutInput) {
  return input.tenders.map((tender) => ({ ...tenderFromInput(tender), paymentRequestId: tender.paymentRequestId }));
}

/** What the sale recorder takes: each tender without its mobile-payment link (cash in shillings keeps its rate). */
function settleTenders(rows: ReturnType<typeof tenders>) {
  return rows.map((row) => ({
    method: row.method,
    amount: row.amount,
    reference: row.reference,
    foreign: "foreign" in row ? row.foreign : null,
  }));
}

type Attempt = { acceptClientPrices: boolean; allowClosedSession: boolean; resolverId?: string };

/**
 * Records one offline sale. Throws an AppError the caller turns into a
 * conflict; a sale is only written when every rule holds (or a manager
 * accepted the difference).
 */
async function recordOffline(
  tx: Prisma.TransactionClient,
  actor: PosActor,
  input: OfflinePosTransactionInput,
  attempt: Attempt,
) {
  const session = await repo.lockAnySession(tx, actor.businessId, input.sessionId);
  if (session.status !== "OPEN" && !attempt.allowClosedSession) {
    throw new AppError(409, "SESSION_CLOSED", "The cash drawer was closed before this offline sale arrived");
  }
  if (!attempt.resolverId) {
    await repo.assertCashierActive(tx, actor.businessId, session.cashierId);
  }
  if (session.terminal.status !== "ACTIVE") throw conflict("This till has been archived");

  const claimed = await claimMobileCharges(tx, {
    businessId: actor.businessId,
    sessionId: session.id,
    tenders: tenders(input),
  });
  const result = await recordSale(
    tx,
    {
      businessId: actor.businessId,
      // The sale is the cashier's, even when a manager accepts it later.
      userId: session.cashierId,
      ipAddress: actor.ipAddress,
      canOverrideDiscount: attempt.resolverId ? true : actor.permissions.includes("pos.discount_override"),
    },
    {
      channel: "POS",
      branchId: session.terminal.branchId,
      warehouseId: session.terminal.warehouseId,
      customerId: input.customerId,
      items: saleLines(input, attempt.acceptClientPrices),
      discountAmount: input.discountAmount,
      discountPercent: input.discountPercent,
      notes: input.notes,
      dueDate: input.dueDate,
      settle: { mode: "tenders", tenders: settleTenders(claimed.tenders) },
      priceCheck: "enforce",
      sessionId: session.id,
      terminalId: session.terminalId,
      clientTransactionId: input.clientTransactionId,
      soldAt: input.clientCreatedAt,
      withReceipt: true,
      offline: true,
    },
  );
  await linkMobileCharges(tx, claimed.ids, result.sale.id);
  if (session.status === "CLOSED") await recomputeClosedSession(tx, actor.businessId, session.id);
  return { session, sale: result.sale };
}

function payloadOf(input: OfflinePosTransactionInput) {
  return JSON.parse(JSON.stringify(input)) as Prisma.InputJsonValue;
}

/**
 * Blueprint 18.2: every offline sale has its own id, is applied at most once,
 * is checked against today's permissions and rules, and a conflict is
 * recorded for a manager instead of being overwritten.
 */
export async function sync(actor: PosActor, transactions: OfflinePosTransactionInput[]): Promise<PosSyncResult[]> {
  const results: PosSyncResult[] = [];
  for (const input of transactions) {
    results.push(await syncOne(actor, input));
  }
  return results;
}

async function syncOne(actor: PosActor, input: OfflinePosTransactionInput): Promise<PosSyncResult> {
  const known = await prisma.posTransaction.findFirst({
    where: { businessId: actor.businessId, clientTransactionId: input.clientTransactionId },
    include: { sale: { select: { saleNumber: true } } },
  });
  if (known) return resultOf(known, known.sale?.saleNumber ?? null);

  const onlineSale = await existingSale(actor.businessId, input.clientTransactionId);
  if (onlineSale) {
    return {
      clientTransactionId: input.clientTransactionId,
      status: "SYNCED",
      saleId: onlineSale.id,
      saleNumber: onlineSale.saleNumber,
      conflictType: null,
      message: null,
    };
  }

  // Only the cashier who owns the drawer can send its sales.
  const session = await prisma.cashierSession.findFirst({
    where: { id: input.sessionId, businessId: actor.businessId },
    select: { cashierId: true, terminalId: true },
  });
  if (!session || session.cashierId !== actor.userId) {
    return {
      clientTransactionId: input.clientTransactionId,
      status: "REJECTED",
      saleId: null,
      saleNumber: null,
      conflictType: null,
      message: "This sale belongs to a cash drawer you do not own",
    };
  }

  try {
    const row = await prisma.$transaction(async (tx) => {
      const { sale } = await recordOffline(tx, actor, input, { acceptClientPrices: false, allowClosedSession: false });
      return tx.posTransaction.create({
        data: {
          businessId: actor.businessId,
          clientTransactionId: input.clientTransactionId,
          terminalId: session.terminalId,
          sessionId: input.sessionId,
          cashierId: actor.userId,
          status: "SYNCED",
          payload: payloadOf(input),
          clientCreatedAt: input.clientCreatedAt,
          saleId: sale.id,
        },
        include: { sale: { select: { saleNumber: true } } },
      });
    });
    return resultOf(row, row.sale?.saleNumber ?? null);
  } catch (error) {
    if (isUniqueViolation(error)) {
      // Sent twice at once: the other request recorded it.
      const again = await prisma.posTransaction.findFirst({
        where: { businessId: actor.businessId, clientTransactionId: input.clientTransactionId },
        include: { sale: { select: { saleNumber: true } } },
      });
      if (again) return resultOf(again, again.sale?.saleNumber ?? null);
    }
    const type = conflictTypeOf(error);
    if (!type) throw error;
    const row = await recordConflict(actor, input, session.terminalId, type, (error as Error).message);
    return resultOf(row, null);
  }
}

async function recordConflict(
  actor: PosActor,
  input: OfflinePosTransactionInput,
  terminalId: string,
  type: PosConflictType,
  detail: string,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const row = await tx.posTransaction.create({
        data: {
          businessId: actor.businessId,
          clientTransactionId: input.clientTransactionId,
          terminalId,
          sessionId: input.sessionId,
          cashierId: actor.userId,
          status: "CONFLICT",
          payload: payloadOf(input),
          clientCreatedAt: input.clientCreatedAt,
          conflictType: type,
          conflictDetail: detail.slice(0, 1000),
        },
      });
      await writeAudit(
        {
          businessId: actor.businessId,
          userId: actor.userId,
          action: "pos.offline_conflict",
          entityType: "PosTransaction",
          entityId: row.id,
          metadata: { clientTransactionId: input.clientTransactionId, conflictType: type },
          ipAddress: actor.ipAddress,
        },
        tx,
      );
      return row;
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return prisma.posTransaction.findFirstOrThrow({
      where: { businessId: actor.businessId, clientTransactionId: input.clientTransactionId },
    });
  }
}

function resultOf(
  row: {
    clientTransactionId: string;
    status: PosSyncResult["status"];
    saleId: string | null;
    conflictType: PosConflictType | null;
    conflictDetail: string | null;
  },
  saleNumber: string | null,
): PosSyncResult {
  return {
    clientTransactionId: row.clientTransactionId,
    status: row.status,
    saleId: row.saleId,
    saleNumber,
    conflictType: row.conflictType,
    message: row.conflictDetail,
  };
}

export function listTransactions(
  actor: PosActor,
  filter: { status?: "SYNCED" | "CONFLICT" | "REJECTED" },
  skip: number,
  take: number,
) {
  const where: Prisma.PosTransactionWhereInput = {
    businessId: actor.businessId,
    ...(actor.permissions.includes("pos.manage") ? {} : { cashierId: actor.userId }),
    ...(filter.status ? { status: filter.status } : {}),
  };
  return Promise.all([
    prisma.posTransaction.findMany({
      where,
      include: { cashier: { select: { fullName: true } }, sale: { select: { totalAmount: true } } },
      orderBy: { receivedAt: "desc" },
      skip,
      take,
    }),
    prisma.posTransaction.count({ where }),
  ]);
}

/**
 * A manager decides what happens to an offline sale that hit a conflict.
 * ACCEPT keeps what the customer was charged (prices) or a late drawer;
 * RETRY runs today's rules again; REJECT records nothing.
 */
export async function resolveConflict(actor: PosActor, id: string, input: ResolvePosConflictInput) {
  const row = await prisma.posTransaction.findFirst({ where: { id, businessId: actor.businessId } });
  if (!row) throw notFound("Offline sale not found");
  if (row.status !== "CONFLICT" || !row.conflictType) throw conflict(`This offline sale is already ${row.status}`);
  if (!allowedResolutions(row.conflictType).includes(input.action)) {
    throw conflict(`${input.action} is not possible for a ${row.conflictType} conflict`);
  }
  const payload = row.payload as unknown as OfflinePosTransactionInput;
  const offline: OfflinePosTransactionInput = { ...payload, clientCreatedAt: new Date(payload.clientCreatedAt) };
  const note = input.note ? `${input.action}: ${input.note}` : input.action;

  const claim = async (tx: Prisma.TransactionClient) => {
    const claimed = await tx.posTransaction.updateMany({
      where: { id: row.id, status: "CONFLICT" },
      data: { resolvedById: actor.userId, resolvedAt: new Date(), resolution: note.slice(0, 500) },
    });
    if (claimed.count === 0) throw conflict("Someone else resolved this offline sale first");
  };
  const audit = (tx: Prisma.TransactionClient, saleId: string | null) =>
    writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "pos.offline_conflict_resolved",
        entityType: "PosTransaction",
        entityId: row.id,
        metadata: { action: input.action, conflictType: row.conflictType, saleId },
        ipAddress: actor.ipAddress,
      },
      tx,
    );

  if (input.action === "REJECT") {
    return prisma.$transaction(async (tx) => {
      await claim(tx);
      await audit(tx, null);
      return tx.posTransaction.update({ where: { id: row.id }, data: { status: "REJECTED" } });
    });
  }

  try {
    return await prisma.$transaction(async (tx) => {
      await claim(tx);
      const { sale } = await recordOffline(tx, actor, offline, {
        acceptClientPrices: input.action === "ACCEPT" && row.conflictType === "PRICE_CHANGED",
        allowClosedSession: input.action === "ACCEPT" || row.conflictType === "SESSION_CLOSED",
        resolverId: input.action === "ACCEPT" ? actor.userId : undefined,
      });
      await audit(tx, sale.id);
      return tx.posTransaction.update({ where: { id: row.id }, data: { status: "SYNCED", saleId: sale.id } });
    });
  } catch (error) {
    const type = conflictTypeOf(error);
    if (!type) throw error;
    // Still in conflict, perhaps a different one: keep it for the manager.
    await prisma.posTransaction.update({
      where: { id: row.id },
      data: { conflictType: type, conflictDetail: (error as Error).message.slice(0, 1000) },
    });
    throw error;
  }
}
