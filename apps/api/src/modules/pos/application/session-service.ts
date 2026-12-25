import type {
  CloseCashierSessionInput,
  CreatePosTerminalInput,
  OpenCashierSessionInput,
  UpdatePosTerminalInput,
} from "@daljir/validation";
import { Prisma } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { conflict, forbidden, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { cashVariance, expectedCash } from "../domain/pos-policy.js";
import * as repo from "../infrastructure/pos-repository.js";
import { assertBranchAccess } from "../../../lib/access-scope.js";

export type PosActor = {
  businessId: string;
  userId: string;
  ipAddress: string | null;
  permissions: readonly string[];
};

const ZERO = new Prisma.Decimal(0);
const canManage = (actor: PosActor) => actor.permissions.includes("pos.manage");

// --------------------------------------------------------------- terminals

export function listTerminals(actor: PosActor, includeArchived: boolean) {
  return prisma.posTerminal.findMany({
    where: { businessId: actor.businessId, ...(includeArchived ? {} : { status: "ACTIVE" }) },
    include: { branch: { select: { name: true } }, warehouse: { select: { name: true } } },
    orderBy: [{ status: "asc" }, { name: "asc" }],
  });
}

async function assertWarehouseInBranch(
  tx: Prisma.TransactionClient,
  businessId: string,
  branchId: string,
  warehouseId: string,
) {
  const warehouse = await tx.warehouse.findFirst({
    where: { id: warehouseId, businessId, branchId },
    select: { status: true },
  });
  if (!warehouse) throw notFound("Warehouse not found in this branch");
  if (warehouse.status !== "ACTIVE") throw conflict("This warehouse is archived");
}

export function createTerminal(actor: PosActor, input: CreatePosTerminalInput) {
  return prisma.$transaction(async (tx) => {
    const branch = await tx.branch.findFirst({ where: { id: input.branchId, businessId: actor.businessId } });
    if (!branch) throw notFound("Branch not found");
    if (branch.status !== "ACTIVE") throw conflict("This branch is archived");
    await assertWarehouseInBranch(tx, actor.businessId, branch.id, input.warehouseId);
    const code = input.code.toUpperCase();
    const taken = await tx.posTerminal.findFirst({ where: { businessId: actor.businessId, code } });
    if (taken) throw conflict(`A till with code ${code} already exists`);
    const terminal = await tx.posTerminal.create({
      data: {
        businessId: actor.businessId,
        branchId: branch.id,
        warehouseId: input.warehouseId,
        name: input.name,
        code,
      },
      include: { branch: { select: { name: true } }, warehouse: { select: { name: true } } },
    });
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "pos.terminal_create",
        entityType: "PosTerminal",
        entityId: terminal.id,
        metadata: { code },
        ipAddress: actor.ipAddress,
      },
      tx,
    );
    return terminal;
  });
}

export function updateTerminal(actor: PosActor, id: string, input: UpdatePosTerminalInput) {
  return prisma.$transaction(async (tx) => {
    const terminal = await repo.findTerminalOr404(tx, actor.businessId, id);
    if (input.warehouseId && input.warehouseId !== terminal.warehouseId) {
      await assertWarehouseInBranch(tx, actor.businessId, terminal.branchId, input.warehouseId);
    }
    if (input.status === "ARCHIVED" || (input.warehouseId && input.warehouseId !== terminal.warehouseId)) {
      const open = await tx.cashierSession.count({ where: { terminalId: terminal.id, status: "OPEN" } });
      if (open > 0) throw conflict("Close this till's cash drawer first");
    }
    const updated = await tx.posTerminal.update({
      where: { id: terminal.id },
      data: { name: input.name, warehouseId: input.warehouseId, status: input.status },
      include: { branch: { select: { name: true } }, warehouse: { select: { name: true } } },
    });
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "pos.terminal_update",
        entityType: "PosTerminal",
        entityId: terminal.id,
        metadata: { ...input },
        ipAddress: actor.ipAddress,
      },
      tx,
    );
    return updated;
  });
}

// ---------------------------------------------------------------- sessions

const sessionInclude = {
  terminal: { select: { name: true } },
  cashier: { select: { fullName: true } },
} satisfies Prisma.CashierSessionInclude;

export function openSession(actor: PosActor, input: OpenCashierSessionInput) {
  return prisma.$transaction(async (tx) => {
    const terminal = await repo.findTerminalOr404(tx, actor.businessId, input.terminalId);
    if (terminal.status !== "ACTIVE") throw conflict("This till is archived");
    assertBranchAccess(terminal.branchId);
    await repo.lockSessionOpening(tx, actor.businessId, terminal.id, actor.userId);
    const busyTill = await tx.cashierSession.findFirst({
      where: { terminalId: terminal.id, status: "OPEN" },
      include: { cashier: { select: { fullName: true } } },
    });
    if (busyTill) throw conflict(`${terminal.name} already has an open drawer (${busyTill.cashier.fullName})`);
    const mine = await tx.cashierSession.findFirst({
      where: { businessId: actor.businessId, cashierId: actor.userId, status: "OPEN" },
    });
    if (mine) throw conflict("You already have an open cash drawer. Close it first.");

    const session = await tx.cashierSession.create({
      data: {
        businessId: actor.businessId,
        terminalId: terminal.id,
        cashierId: actor.userId,
        openingFloat: new Prisma.Decimal(input.openingFloat),
      },
      include: sessionInclude,
    });
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "pos.session_open",
        entityType: "CashierSession",
        entityId: session.id,
        metadata: { terminalId: terminal.id, openingFloat: session.openingFloat.toFixed(2) },
        ipAddress: actor.ipAddress,
      },
      tx,
    );
    return session;
  });
}

export function currentSession(actor: PosActor) {
  return prisma.cashierSession.findFirst({
    where: { businessId: actor.businessId, cashierId: actor.userId, status: "OPEN" },
    include: sessionInclude,
  });
}

export async function getSession(actor: PosActor, id: string) {
  const session = await prisma.cashierSession.findFirst({
    where: { id, businessId: actor.businessId },
    include: sessionInclude,
  });
  if (!session) throw notFound("Cash drawer session not found");
  if (session.cashierId !== actor.userId && !canManage(actor)) throw forbidden();
  return session;
}

export function listSessions(
  actor: PosActor,
  filter: { status?: "OPEN" | "CLOSED"; terminalId?: string },
  skip: number,
  take: number,
) {
  const where: Prisma.CashierSessionWhereInput = {
    businessId: actor.businessId,
    ...(canManage(actor) ? {} : { cashierId: actor.userId }),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.terminalId ? { terminalId: filter.terminalId } : {}),
  };
  return Promise.all([
    prisma.cashierSession.findMany({ where, include: sessionInclude, orderBy: { openedAt: "desc" }, skip, take }),
    prisma.cashierSession.count({ where }),
  ]);
}

/** Money through the drawer so far, by payment method. */
export async function sessionTotals(
  db: Prisma.TransactionClient | typeof prisma,
  businessId: string,
  session: {
    id: string;
    openingFloat: Prisma.Decimal;
  },
) {
  const [rows, sales] = await Promise.all([
    repo.sessionCashTotals(db as Prisma.TransactionClient, businessId, session.id),
    db.sale.aggregate({
      where: { businessId, sessionId: session.id, status: "COMPLETED" },
      _sum: { totalAmount: true },
      _count: true,
    }),
  ]);
  const byMethod = new Map<string, { received: Prisma.Decimal; refunded: Prisma.Decimal }>();
  for (const row of rows) {
    const entry = byMethod.get(row.method) ?? { received: ZERO, refunded: ZERO };
    const amount = row._sum.amount ?? ZERO;
    if (row.kind === "REFUND") entry.refunded = entry.refunded.plus(amount);
    else entry.received = entry.received.plus(amount);
    byMethod.set(row.method, entry);
  }
  const cash = byMethod.get("CASH");
  return {
    salesCount: sales._count,
    salesTotal: sales._sum.totalAmount ?? ZERO,
    cashInDrawer: expectedCash({
      openingFloat: session.openingFloat,
      cashReceived: cash?.received ?? null,
      cashRefunded: cash?.refunded ?? null,
    }),
    payments: [...byMethod.entries()].map(([method, value]) => ({ method, ...value })),
  };
}

/**
 * Closes the drawer: the cashier counts the cash, the server works out what
 * should be there, and the difference is kept. Only the cashier or a manager.
 */
export function closeSession(actor: PosActor, id: string, input: CloseCashierSessionInput) {
  return prisma.$transaction(async (tx) => {
    const session = await repo.lockOpenSession(tx, {
      businessId: actor.businessId,
      sessionId: id,
      userId: actor.userId,
      canManage: canManage(actor),
    });
    const totals = await sessionTotals(tx, actor.businessId, session);
    const counted = new Prisma.Decimal(input.countedCash);
    const variance = cashVariance(counted, totals.cashInDrawer);
    const closed = await tx.cashierSession.update({
      where: { id: session.id },
      data: {
        status: "CLOSED",
        expectedCash: totals.cashInDrawer,
        countedCash: counted,
        cashVariance: variance,
        closingNotes: input.closingNotes ?? null,
        closedAt: new Date(),
        closedById: actor.userId,
      },
      include: sessionInclude,
    });
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "pos.session_close",
        entityType: "CashierSession",
        entityId: session.id,
        metadata: {
          expectedCash: totals.cashInDrawer.toFixed(2),
          countedCash: counted.toFixed(2),
          cashVariance: variance.toFixed(2),
        },
        ipAddress: actor.ipAddress,
      },
      tx,
    );
    return closed;
  });
}

/**
 * An offline sale accepted into a drawer that was already closed changes
 * what the drawer should have held; recompute it from the payments.
 */
export async function recomputeClosedSession(tx: Prisma.TransactionClient, businessId: string, sessionId: string) {
  const session = await tx.cashierSession.findUniqueOrThrow({ where: { id: sessionId } });
  if (session.status !== "CLOSED" || session.countedCash === null) return;
  const totals = await sessionTotals(tx, businessId, session);
  await tx.cashierSession.update({
    where: { id: session.id },
    data: { expectedCash: totals.cashInDrawer, cashVariance: cashVariance(session.countedCash, totals.cashInDrawer) },
  });
}
