import type {
  AccountingPeriodSummary,
  BalanceSheet,
  CashFlow,
  GeneralLedger,
  JournalEntryDetail,
  JournalSource,
  JournalStatus,
  LedgerAccountSummary,
  LedgerHealth,
  PaymentAccountSummary,
  ProfitAndLoss,
  TrialBalance,
} from "@daljir/types";
import {
  createLedgerAccountSchema,
  createPaymentAccountSchema,
  journalDraftSchema,
  ledgerAsOfQuerySchema,
  ledgerRangeQuerySchema,
  reverseJournalSchema,
  updateLedgerAccountSchema,
  updatePaymentAccountSchema,
} from "@daljir/validation";
import { Prisma as PrismaNs, type LedgerAccount, type PaymentAccount, type Prisma } from "@prisma/client";
import type { Request, Response } from "express";
import { clientIp } from "../../../lib/business-setup.js";
import { badRequest, forbidden } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { sendData } from "../../../lib/response.js";
import { paginationParams } from "../../inventory/mappers.js";
import * as service from "../application/accounting-service.js";
import { dayRange } from "../domain/ledger-math.js";
import type { EntryRow } from "../infrastructure/ledger-queries.js";

function actor(req: Request): service.AccountingActor {
  if (!req.tenant || !req.auth) throw forbidden();
  return {
    businessId: req.tenant.businessId,
    userId: req.auth.userId,
    ipAddress: clientIp(req.ip),
    permissions: req.tenant.permissions,
  };
}

function id(req: Request) {
  const value = req.params.id;
  if (typeof value !== "string" || !value) throw badRequest("Missing id");
  return value;
}

const money = (value: Prisma.Decimal) => value.toFixed(2);
const iso = (value: Date | null) => value?.toISOString() ?? null;

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

/** Reports post pending documents first, unless `?sync=false`. */
async function fresh(req: Request) {
  if (req.query.sync !== "false") await service.syncLedger(actor(req), 200);
}

function accountDto(account: LedgerAccount & { balance: Prisma.Decimal }): LedgerAccountSummary {
  return {
    id: account.id,
    code: account.code,
    name: account.name,
    type: account.type,
    systemKey: account.systemKey,
    parentId: account.parentId,
    description: account.description,
    status: account.status,
    balance: money(account.balance),
  };
}

function entryDto(entry: EntryRow): JournalEntryDetail {
  return {
    id: entry.id,
    entryNumber: entry.entryNumber,
    entryDate: entry.entryDate.toISOString(),
    status: entry.status,
    source: entry.source,
    sourceId: entry.sourceId,
    memo: entry.memo,
    totalDebit: money(entry.totalDebit),
    totalCredit: money(entry.totalCredit),
    reversesId: entry.reversesId,
    reversedById: entry.reversal?.id ?? null,
    periodName: entry.period?.name ?? null,
    postedAt: iso(entry.postedAt),
    createdByName: entry.createdBy?.fullName ?? null,
    lines: entry.lines.map((line) => ({
      id: line.id,
      lineNo: line.lineNo,
      accountId: line.accountId,
      accountCode: line.account.code,
      accountName: line.account.name,
      debit: money(line.debit),
      credit: money(line.credit),
      description: line.description,
      partyType: line.partyType,
      partyId: line.partyId,
    })),
  };
}

function paymentAccountDto(
  row: PaymentAccount & { account: LedgerAccount; balance?: Prisma.Decimal },
): PaymentAccountSummary {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    accountId: row.accountId,
    accountName: `${row.account.code} ${row.account.name}`,
    methods: row.methods,
    status: row.status,
    balance: row.balance ? money(row.balance) : "0.00",
  };
}

function periodDto(period: Awaited<ReturnType<typeof service.listPeriods>>[number]): AccountingPeriodSummary {
  return {
    id: period.id,
    name: period.name,
    startsAt: period.startsAt.toISOString(),
    endsAt: period.endsAt.toISOString(),
    status: period.status,
    closedAt: iso(period.closedAt),
    entryCount: period._count.entries,
  };
}

// accounts
export async function listAccounts(req: Request, res: Response) {
  await fresh(req);
  return sendData(res, (await service.listAccounts(actor(req))).map(accountDto));
}
export async function createAccount(req: Request, res: Response) {
  return sendData(
    res,
    accountDto(await service.createAccount(actor(req), createLedgerAccountSchema.parse(req.body))),
    201,
  );
}
export async function updateAccount(req: Request, res: Response) {
  const updated = await service.updateAccount(actor(req), id(req), updateLedgerAccountSchema.parse(req.body));
  const withBalance = (await service.listAccounts(actor(req))).find((row) => row.id === updated.id);
  return sendData(res, accountDto(withBalance ?? { ...updated, balance: new PrismaNs.Decimal(0) }));
}

// payment accounts
export async function listPaymentAccounts(req: Request, res: Response) {
  await fresh(req);
  return sendData(res, (await service.listPaymentAccounts(actor(req))).map(paymentAccountDto));
}
export async function createPaymentAccount(req: Request, res: Response) {
  return sendData(
    res,
    paymentAccountDto(await service.createPaymentAccount(actor(req), createPaymentAccountSchema.parse(req.body))),
    201,
  );
}
export async function updatePaymentAccount(req: Request, res: Response) {
  return sendData(
    res,
    paymentAccountDto(
      await service.updatePaymentAccount(actor(req), id(req), updatePaymentAccountSchema.parse(req.body)),
    ),
  );
}

// periods
export async function listPeriods(req: Request, res: Response) {
  return sendData(res, (await service.listPeriods(actor(req))).map(periodDto));
}
export async function closePeriod(req: Request, res: Response) {
  return sendData(res, periodDto(await service.closePeriod(actor(req), id(req))));
}
export async function reopenPeriod(req: Request, res: Response) {
  return sendData(res, periodDto(await service.reopenPeriod(actor(req), id(req))));
}

// journals
const STATUSES = ["DRAFT", "POSTED"] as const;
const SOURCES = [
  "MANUAL",
  "SALE",
  "SALE_RETURN",
  "CUSTOMER_PAYMENT",
  "CUSTOMER_REFUND",
  "PURCHASE",
  "PURCHASE_RETURN",
  "SUPPLIER_PAYMENT",
  "SUPPLIER_INVOICE",
  "EXPENSE",
  "STOCK_MOVEMENT",
  "CASH_DRAWER",
  "REVERSAL",
] as const;

export async function listEntries(req: Request, res: Response) {
  await fresh(req);
  const page = paginationParams(req.query);
  const who = actor(req);
  const range = ledgerRangeQuerySchema.parse(req.query);
  let from: Date | undefined;
  let to: Date | undefined;
  if (range.from || range.to) {
    const business = await prisma.business.findUniqueOrThrow({
      where: { id: who.businessId },
      select: { timezone: true },
    });
    const resolved = dayRange({ from: range.from ?? "2000-01-01", to: range.to, timeZone: business.timezone });
    from = resolved.start;
    to = resolved.end;
  }
  const [rows, total] = await service.listEntries(
    who,
    {
      status: oneOf<JournalStatus>(req.query.status, STATUSES),
      source: oneOf<JournalSource>(req.query.source, SOURCES),
      accountId: typeof req.query.accountId === "string" && req.query.accountId ? req.query.accountId : undefined,
      search: typeof req.query.search === "string" && req.query.search.trim() ? req.query.search.trim() : undefined,
      from,
      to,
    },
    page.skip,
    page.take,
  );
  return sendData(res, rows.map(entryDto), 200, {
    page: page.page,
    pageSize: page.pageSize,
    total,
    totalPages: Math.ceil(total / page.pageSize),
  });
}
export async function getEntry(req: Request, res: Response) {
  return sendData(res, entryDto(await service.getEntry(actor(req), id(req))));
}
export async function createDraft(req: Request, res: Response) {
  return sendData(res, entryDto(await service.createDraft(actor(req), journalDraftSchema.parse(req.body))), 201);
}
export async function updateDraft(req: Request, res: Response) {
  return sendData(res, entryDto(await service.updateDraft(actor(req), id(req), journalDraftSchema.parse(req.body))));
}
export async function deleteDraft(req: Request, res: Response) {
  await service.deleteDraft(actor(req), id(req));
  return sendData(res, { deleted: true });
}
export async function postDraft(req: Request, res: Response) {
  return sendData(res, entryDto(await service.postDraft(actor(req), id(req))));
}
export async function reverseEntry(req: Request, res: Response) {
  return sendData(
    res,
    entryDto(await service.reverse(actor(req), id(req), reverseJournalSchema.parse(req.body ?? {}))),
    201,
  );
}

// sync and health
export async function sync(req: Request, res: Response) {
  return sendData(res, await service.syncLedger(actor(req)));
}
export async function health(req: Request, res: Response) {
  const result = await service.ledgerHealth(actor(req));
  const body: LedgerHealth = {
    checkedAt: result.checkedAt.toISOString(),
    pending: result.pending,
    checks: result.checks.map((check) => ({
      key: check.key as LedgerHealth["checks"][number]["key"],
      ok: check.ok,
      ledger: money(check.ledger),
      subledger: money(check.subledger),
      difference: money(check.difference),
    })),
  };
  return sendData(res, body);
}

// reports
export async function trialBalance(req: Request, res: Response) {
  await fresh(req);
  const { asOf } = ledgerAsOfQuerySchema.parse(req.query);
  const result = await service.trialBalance(actor(req), asOf);
  const body: TrialBalance = {
    asOf: result.asOf,
    rows: result.rows.map((row) => ({
      accountId: row.accountId,
      code: row.code,
      name: row.name,
      type: row.type,
      debit: money(row.debit),
      credit: money(row.credit),
    })),
    totalDebit: money(result.totalDebit),
    totalCredit: money(result.totalCredit),
    balanced: result.balanced,
  };
  return sendData(res, body);
}

export async function generalLedger(req: Request, res: Response) {
  await fresh(req);
  const range = ledgerRangeQuerySchema.parse(req.query);
  const result = await service.generalLedger(actor(req), id(req), range);
  const body: GeneralLedger = {
    account: { id: result.account.id, code: result.account.code, name: result.account.name, type: result.account.type },
    from: result.from,
    to: result.to,
    openingBalance: money(result.opening),
    closingBalance: money(result.closing),
    lines: result.rows.map(({ line, balance }) => ({
      entryId: line.entry.id,
      entryNumber: line.entry.entryNumber,
      date: line.entry.entryDate.toISOString(),
      source: line.entry.source,
      memo: line.entry.memo,
      description: line.description,
      debit: money(line.debit),
      credit: money(line.credit),
      balance: money(balance),
    })),
  };
  return sendData(res, body);
}

const section = (value: {
  rows: Array<{ accountId: string; code: string; name: string; amount: Prisma.Decimal }>;
  total: Prisma.Decimal;
}) => ({
  rows: value.rows.map((row) => ({ ...row, amount: money(row.amount) })),
  total: money(value.total),
});

export async function profitAndLoss(req: Request, res: Response) {
  await fresh(req);
  const result = await service.profitAndLossReport(actor(req), ledgerRangeQuerySchema.parse(req.query));
  const body: ProfitAndLoss = {
    from: result.from,
    to: result.to,
    income: section(result.income),
    costOfSales: section(result.costOfSales),
    grossProfit: money(result.grossProfit),
    expenses: section(result.expenses),
    netProfit: money(result.netProfit),
  };
  return sendData(res, body);
}

export async function balanceSheet(req: Request, res: Response) {
  await fresh(req);
  const { asOf } = ledgerAsOfQuerySchema.parse(req.query);
  const result = await service.balanceSheetReport(actor(req), asOf);
  const body: BalanceSheet = {
    asOf: result.asOf,
    assets: section(result.assets),
    liabilities: section(result.liabilities),
    equity: section(result.equity),
    currentEarnings: money(result.currentEarnings),
    totalLiabilitiesAndEquity: money(result.totalLiabilitiesAndEquity),
    balanced: result.balanced,
  };
  return sendData(res, body);
}

export async function cashFlow(req: Request, res: Response) {
  await fresh(req);
  const result = await service.cashFlowReport(actor(req), ledgerRangeQuerySchema.parse(req.query));
  const body: CashFlow = {
    from: result.from,
    to: result.to,
    openingCash: money(result.opening),
    inflows: result.inflows.map((row) => ({ key: row.key, amount: money(row.amount) })),
    outflows: result.outflows.map((row) => ({ key: row.key, amount: money(row.amount) })),
    netChange: money(result.net),
    closingCash: money(result.closing),
  };
  return sendData(res, body);
}
