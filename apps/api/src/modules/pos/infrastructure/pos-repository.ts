import type { Prisma } from "@prisma/client";
import { AppError, conflict, forbidden, notFound } from "../../../lib/errors.js";

type Db = Prisma.TransactionClient;

export async function findTerminalOr404(db: Db, businessId: string, id: string) {
  const terminal = await db.posTerminal.findFirst({ where: { id, businessId } });
  if (!terminal) throw notFound("Till not found");
  return terminal;
}

/** Serialises opening a drawer for the same till, and for the same cashier. */
export async function lockSessionOpening(db: Db, businessId: string, terminalId: string, cashierId: string) {
  const keys = [`pos-session:terminal:${terminalId}`, `pos-session:cashier:${businessId}:${cashierId}`].sort();
  for (const key of keys) {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
}

async function lockSessionRow(db: Db, businessId: string, sessionId: string) {
  await db.$queryRaw`SELECT "id" FROM "cashier_sessions" WHERE "id" = ${sessionId}::uuid FOR NO KEY UPDATE`;
  const session = await db.cashierSession.findFirst({
    where: { id: sessionId, businessId },
    include: { terminal: true },
  });
  if (!session) throw notFound("Cash drawer session not found");
  return session;
}

/**
 * The drawer a sale or refund goes into. Locked for the rest of the
 * transaction, so it cannot be closed half way through a checkout.
 */
export async function lockOpenSession(
  db: Db,
  args: { businessId: string; sessionId: string; userId: string; canManage: boolean },
) {
  const session = await lockSessionRow(db, args.businessId, args.sessionId);
  if (session.cashierId !== args.userId && !args.canManage) {
    throw forbidden("This cash drawer belongs to another cashier");
  }
  if (session.status !== "OPEN") {
    throw new AppError(409, "SESSION_CLOSED", "This cash drawer is closed. Open a new session to keep selling.");
  }
  if (session.terminal.status !== "ACTIVE") {
    throw conflict("This till is archived");
  }
  return session;
}

/** Any session (open or closed), locked; used when an offline sale arrives late. */
export function lockAnySession(db: Db, businessId: string, sessionId: string) {
  return lockSessionRow(db, businessId, sessionId);
}

export async function sessionCashTotals(db: Db, businessId: string, sessionId: string) {
  const rows = await db.payment.groupBy({
    by: ["method", "kind"],
    where: { businessId, sessionId, status: "COMPLETED" },
    _sum: { amount: true },
  });
  return rows;
}

export async function assertCashierActive(db: Db, businessId: string, userId: string) {
  const membership = await db.membership.findFirst({
    where: { businessId, userId },
    select: { status: true, user: { select: { status: true } } },
  });
  if (!membership || membership.status !== "ACTIVE" || membership.user.status !== "ACTIVE") {
    throw new AppError(409, "CASHIER_SUSPENDED", "The cashier who made this sale is no longer active");
  }
}
