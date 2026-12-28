import {
  closeCashierSessionSchema,
  createPosTerminalSchema,
  openCashierSessionSchema,
  posCheckoutSchema,
  posMobileChargeSchema,
  posHeartbeatSchema,
  posSyncSchema,
  resolvePosConflictSchema,
  updateDiscountPolicySchema,
  updatePosTerminalSchema,
} from "@daljir/validation";
import type { Request, Response } from "express";
import { clientIp } from "../../../lib/business-setup.js";
import { badRequest, forbidden, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { sendData } from "../../../lib/response.js";
import { paginationParams } from "../../inventory/mappers.js";
import { serializeDebt, serializeInvoice, serializePayment, serializeSale } from "../../sales/serialize.js";
import * as catalog from "../application/catalog-service.js";
import * as checkout from "../application/checkout-service.js";
import * as mobile from "../application/mobile-charge-service.js";
import { paymentRequestDto } from "../../integrations/presentation/dto.js";
import * as sessions from "../application/session-service.js";
import { receiptDto, sessionDetailDto, sessionDto, terminalDto, transactionDto } from "./pos-serializers.js";

function actor(req: Request): sessions.PosActor {
  if (!req.tenant || !req.auth) throw forbidden();
  return {
    businessId: req.tenant.businessId,
    userId: req.auth.userId,
    ipAddress: clientIp(req.ip),
    permissions: req.tenant.permissions,
  };
}

function param(req: Request, name: string) {
  const value = req.params[name];
  if (typeof value !== "string" || !value) throw badRequest(`Missing ${name}`);
  return value;
}

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

// terminals
export async function listTerminals(req: Request, res: Response) {
  const rows = await sessions.listTerminals(actor(req), req.query.includeArchived === "true");
  return sendData(res, rows.map(terminalDto));
}
export async function createTerminal(req: Request, res: Response) {
  return sendData(
    res,
    terminalDto(await sessions.createTerminal(actor(req), createPosTerminalSchema.parse(req.body))),
    201,
  );
}
export async function updateTerminal(req: Request, res: Response) {
  const row = await sessions.updateTerminal(actor(req), param(req, "id"), updatePosTerminalSchema.parse(req.body));
  return sendData(res, terminalDto(row));
}

// sessions
export async function openSession(req: Request, res: Response) {
  const session = await sessions.openSession(actor(req), openCashierSessionSchema.parse(req.body));
  return sendData(res, sessionDto(session), 201);
}
export async function currentSession(req: Request, res: Response) {
  const who = actor(req);
  const session = await sessions.currentSession(who);
  if (!session) return sendData(res, null);
  return sendData(res, sessionDetailDto(session, await sessions.sessionTotals(prisma, who.businessId, session)));
}
export async function getSession(req: Request, res: Response) {
  const who = actor(req);
  const session = await sessions.getSession(who, param(req, "id"));
  return sendData(res, sessionDetailDto(session, await sessions.sessionTotals(prisma, who.businessId, session)));
}
export async function listSessions(req: Request, res: Response) {
  const page = paginationParams(req.query);
  const [rows, total] = await sessions.listSessions(
    actor(req),
    { status: oneOf(req.query.status, ["OPEN", "CLOSED"] as const), terminalId: text(req.query.terminalId) },
    page.skip,
    page.take,
  );
  return sendData(res, rows.map(sessionDto), 200, {
    page: page.page,
    pageSize: page.pageSize,
    total,
    totalPages: Math.ceil(total / page.pageSize),
  });
}
export async function closeSession(req: Request, res: Response) {
  const who = actor(req);
  const session = await sessions.closeSession(who, param(req, "id"), closeCashierSessionSchema.parse(req.body));
  return sendData(res, sessionDetailDto(session, await sessions.sessionTotals(prisma, who.businessId, session)));
}

// checkout
export async function postCheckout(req: Request, res: Response) {
  const who = actor(req);
  const { saleId, replayed } = await checkout.checkout(who, posCheckoutSchema.parse(req.body));
  const result = await checkout.loadCheckoutResult(who.businessId, saleId);
  if (replayed) res.setHeader("Idempotency-Replayed", "true");
  return sendData(
    res,
    {
      ...serializeSale(result.sale),
      invoice: result.invoice ? serializeInvoice(result.invoice) : null,
      payments: result.payments.map(serializePayment),
      debt: result.debt ? serializeDebt(result.debt) : null,
      receipt: result.receipt ? receiptDto(result.receipt) : null,
      replayed,
    },
    replayed ? 200 : 201,
  );
}

/** Records that a till is alive and how many offline sales it holds, for the tills page. */
export async function postHeartbeat(req: Request, res: Response) {
  const input = posHeartbeatSchema.parse(req.body);
  const who = actor(req);
  const updated = await prisma.posTerminal.updateMany({
    where: { id: input.terminalId, businessId: who.businessId },
    data: { lastSyncAt: new Date(), lastSyncQueued: input.queued },
  });
  if (updated.count === 0) throw notFound("Till not found");
  return sendData(res, { recorded: true });
}

export async function postSync(req: Request, res: Response) {
  const input = posSyncSchema.parse(req.body);
  return sendData(res, await checkout.sync(actor(req), input.transactions));
}

export async function listTransactions(req: Request, res: Response) {
  const page = paginationParams(req.query);
  const [rows, total] = await checkout.listTransactions(
    actor(req),
    { status: oneOf(req.query.status, ["SYNCED", "CONFLICT", "REJECTED"] as const) },
    page.skip,
    page.take,
  );
  return sendData(res, rows.map(transactionDto), 200, {
    page: page.page,
    pageSize: page.pageSize,
    total,
    totalPages: Math.ceil(total / page.pageSize),
  });
}

export async function resolveTransaction(req: Request, res: Response) {
  const who = actor(req);
  const row = await checkout.resolveConflict(who, param(req, "id"), resolvePosConflictSchema.parse(req.body));
  const full = await prisma.posTransaction.findUniqueOrThrow({
    where: { id: row.id },
    include: { cashier: { select: { fullName: true } }, sale: { select: { totalAmount: true } } },
  });
  return sendData(res, transactionDto(full));
}

// catalog, receipts, discount limit
export async function getCatalog(req: Request, res: Response) {
  const terminalId = text(req.query.terminalId);
  if (!terminalId) throw badRequest("terminalId is required");
  return sendData(res, await catalog.catalogFor(actor(req), terminalId));
}
export async function getReceipt(req: Request, res: Response) {
  return sendData(res, receiptDto(await catalog.getReceipt(actor(req), param(req, "saleId"))));
}
export async function printReceipt(req: Request, res: Response) {
  return sendData(res, receiptDto(await catalog.printReceipt(actor(req), param(req, "saleId"))));
}
export async function getDiscountPolicy(req: Request, res: Response) {
  return sendData(res, await catalog.getDiscountPolicy(actor(req)));
}
export async function setDiscountPolicy(req: Request, res: Response) {
  const input = updateDiscountPolicySchema.parse(req.body);
  return sendData(res, await catalog.setDiscountPolicy(actor(req), input.maxDiscountPercent));
}

// mobile money at the till
export async function getMobileMoney(req: Request, res: Response) {
  return sendData(res, await mobile.mobileMoneyStatus(actor(req).businessId));
}
export async function postMobileCharge(req: Request, res: Response) {
  const row = await mobile.createMobileCharge(actor(req), posMobileChargeSchema.parse(req.body));
  mobile.sendMobileChargeNow(row.id);
  return sendData(res, paymentRequestDto(row), 201);
}
export async function getMobileCharge(req: Request, res: Response) {
  return sendData(res, paymentRequestDto(await mobile.getMobileCharge(actor(req), param(req, "id"))));
}
export async function cancelMobileCharge(req: Request, res: Response) {
  return sendData(res, paymentRequestDto(await mobile.cancelMobileCharge(actor(req), param(req, "id"))));
}
