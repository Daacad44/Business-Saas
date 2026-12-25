import type {
  CashierSessionDetail,
  CashierSessionSummary,
  PaymentMethod,
  PosTerminalSummary,
  PosTransactionSummary,
  ReceiptSnapshot,
  ReceiptSummary,
} from "@daljir/types";
import type { Prisma } from "@prisma/client";

const money = (value: Prisma.Decimal | null | undefined) =>
  value === null || value === undefined ? null : value.toFixed(2);

export function terminalDto(
  terminal: Prisma.PosTerminalGetPayload<{
    include: { branch: { select: { name: true } }; warehouse: { select: { name: true } } };
  }>,
): PosTerminalSummary {
  return {
    id: terminal.id,
    branchId: terminal.branchId,
    warehouseId: terminal.warehouseId,
    name: terminal.name,
    code: terminal.code,
    status: terminal.status,
    branchName: terminal.branch?.name ?? null,
    warehouseName: terminal.warehouse?.name ?? null,
    lastSyncAt: terminal.lastSyncAt?.toISOString() ?? null,
    lastSyncQueued: terminal.lastSyncQueued,
  };
}

type SessionRow = Prisma.CashierSessionGetPayload<{
  include: { terminal: { select: { name: true } }; cashier: { select: { fullName: true } } };
}>;

export function sessionDto(session: SessionRow): CashierSessionSummary {
  return {
    id: session.id,
    terminalId: session.terminalId,
    terminalName: session.terminal?.name ?? null,
    cashierId: session.cashierId,
    cashierName: session.cashier?.fullName ?? null,
    status: session.status,
    openingFloat: session.openingFloat.toFixed(2),
    expectedCash: money(session.expectedCash),
    countedCash: money(session.countedCash),
    cashVariance: money(session.cashVariance),
    closingNotes: session.closingNotes,
    openedAt: session.openedAt.toISOString(),
    closedAt: session.closedAt?.toISOString() ?? null,
  };
}

export function sessionDetailDto(
  session: SessionRow,
  totals: {
    salesCount: number;
    salesTotal: Prisma.Decimal;
    cashInDrawer: Prisma.Decimal;
    payments: Array<{ method: string; received: Prisma.Decimal; refunded: Prisma.Decimal }>;
  },
): CashierSessionDetail {
  return {
    ...sessionDto(session),
    salesCount: totals.salesCount,
    salesTotal: totals.salesTotal.toFixed(2),
    cashInDrawer: totals.cashInDrawer.toFixed(2),
    payments: totals.payments.map((row) => ({
      method: row.method as PaymentMethod,
      received: row.received.toFixed(2),
      refunded: row.refunded.toFixed(2),
    })),
  };
}

export function receiptDto(receipt: {
  id: string;
  saleId: string;
  receiptNumber: string;
  printCount: number;
  lastPrintedAt: Date | null;
  issuedAt: Date;
  snapshot: Prisma.JsonValue;
}): ReceiptSummary {
  return {
    id: receipt.id,
    saleId: receipt.saleId,
    receiptNumber: receipt.receiptNumber,
    printCount: receipt.printCount,
    lastPrintedAt: receipt.lastPrintedAt?.toISOString() ?? null,
    issuedAt: receipt.issuedAt.toISOString(),
    snapshot: receipt.snapshot as unknown as ReceiptSnapshot,
  };
}

export function transactionDto(
  row: Prisma.PosTransactionGetPayload<{
    include: { cashier: { select: { fullName: true } }; sale: { select: { totalAmount: true } } };
  }>,
): PosTransactionSummary {
  return {
    id: row.id,
    clientTransactionId: row.clientTransactionId,
    terminalId: row.terminalId,
    sessionId: row.sessionId,
    cashierId: row.cashierId,
    cashierName: row.cashier?.fullName ?? null,
    status: row.status,
    clientCreatedAt: row.clientCreatedAt.toISOString(),
    saleId: row.saleId,
    conflictType: row.conflictType,
    conflictDetail: row.conflictDetail,
    resolution: row.resolution,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    receivedAt: row.receivedAt.toISOString(),
    totalAmount: money(row.sale?.totalAmount),
  };
}
