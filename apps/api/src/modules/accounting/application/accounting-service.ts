import {
  ensureLedger,
  normaliseLines,
  pendingDocumentCount,
  postPendingDocuments,
  postingPeriod,
  reverseEntry,
  UnbalancedEntryError,
} from "@daljir/database";
import type {
  CreateLedgerAccountInput,
  CreatePaymentAccountInput,
  JournalDraftInput,
  UpdateLedgerAccountInput,
  UpdatePaymentAccountInput,
} from "@daljir/validation";
import { Prisma, type JournalSource, type JournalStatus, type PaymentMethod } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { conflict, forbidden, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { asOfEnd, balanceSheet, dayRange, normalBalance, profitAndLoss } from "../domain/ledger-math.js";
import { accountTotals, entryInclude } from "../infrastructure/ledger-queries.js";

export type AccountingActor = {
  businessId: string;
  userId: string;
  ipAddress: string | null;
  permissions: readonly string[];
};

const ZERO = new Prisma.Decimal(0);

async function timeZoneOf(businessId: string) {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
  return business.timezone;
}

async function audit(
  actor: AccountingActor,
  action: string,
  entityType: string,
  entityId: string,
  metadata?: Record<string, unknown>,
  tx?: Prisma.TransactionClient,
) {
  await writeAudit(
    {
      businessId: actor.businessId,
      userId: actor.userId,
      action,
      entityType,
      entityId,
      metadata: metadata as Prisma.InputJsonValue | undefined,
      ipAddress: actor.ipAddress,
    },
    tx,
  );
}

/** Brings the ledger up to date (chart, then every unposted document). */
export async function syncLedger(actor: AccountingActor, limit = 500) {
  await ensureLedger(prisma, actor.businessId);
  return postPendingDocuments(prisma, { businessId: actor.businessId, limit, userId: null });
}

// ------------------------------------------------------------------ accounts

export async function listAccounts(actor: AccountingActor) {
  await ensureLedger(prisma, actor.businessId);
  const totals = await accountTotals(actor.businessId, {});
  const accounts = await prisma.ledgerAccount.findMany({
    where: { businessId: actor.businessId },
    orderBy: { code: "asc" },
  });
  const byId = new Map(totals.map((row) => [row.accountId, row]));
  return accounts.map((account) => {
    const total = byId.get(account.id);
    return { ...account, balance: normalBalance(account.type, total?.debit ?? ZERO, total?.credit ?? ZERO) };
  });
}

async function assertCodeFree(businessId: string, code: string, exceptId?: string) {
  const taken = await prisma.ledgerAccount.findFirst({
    where: { businessId, code, ...(exceptId ? { id: { not: exceptId } } : {}) },
  });
  if (taken) throw conflict(`Account code ${code} is already used by ${taken.name}`);
}

async function assertParent(businessId: string, parentId: string, type: string, selfId?: string) {
  if (parentId === selfId) throw conflict("An account cannot be its own parent");
  const parent = await prisma.ledgerAccount.findFirst({ where: { id: parentId, businessId } });
  if (!parent) throw notFound("Parent account not found");
  if (parent.type !== type) throw conflict("A sub-account must have the same type as its parent");
}

export async function createAccount(actor: AccountingActor, input: CreateLedgerAccountInput) {
  await ensureLedger(prisma, actor.businessId);
  await assertCodeFree(actor.businessId, input.code);
  if (input.parentId) await assertParent(actor.businessId, input.parentId, input.type);
  const account = await prisma.ledgerAccount.create({
    data: {
      businessId: actor.businessId,
      code: input.code,
      name: input.name,
      type: input.type,
      parentId: input.parentId ?? null,
      description: input.description ?? null,
    },
  });
  await audit(actor, "ledger_account.create", "LedgerAccount", account.id, { code: account.code });
  return { ...account, balance: ZERO };
}

export async function updateAccount(actor: AccountingActor, id: string, input: UpdateLedgerAccountInput) {
  const account = await prisma.ledgerAccount.findFirst({ where: { id, businessId: actor.businessId } });
  if (!account) throw notFound("Account not found");
  if (input.code && input.code !== account.code) await assertCodeFree(actor.businessId, input.code, account.id);
  if (input.parentId) await assertParent(actor.businessId, input.parentId, account.type, account.id);
  if (input.status === "ARCHIVED") {
    if (account.systemKey) throw conflict("System accounts are used by automatic postings and cannot be archived");
    const totals = await prisma.journalLine.aggregate({
      where: { accountId: account.id, entry: { status: "POSTED" } },
      _sum: { debit: true, credit: true },
    });
    if (!(totals._sum.debit ?? ZERO).eq(totals._sum.credit ?? ZERO)) {
      throw conflict("Move this account's balance elsewhere before archiving it");
    }
  }
  const updated = await prisma.ledgerAccount.update({
    where: { id: account.id },
    data: {
      code: input.code,
      name: input.name,
      parentId: input.parentId,
      description: input.description,
      status: input.status,
    },
  });
  await audit(actor, "ledger_account.update", "LedgerAccount", account.id, { ...input });
  return updated;
}

// ---------------------------------------------------------- payment accounts

export async function listPaymentAccounts(actor: AccountingActor) {
  await ensureLedger(prisma, actor.businessId);
  const accounts = await prisma.paymentAccount.findMany({
    where: { businessId: actor.businessId },
    include: { account: true },
    orderBy: { createdAt: "asc" },
  });
  const totals = await accountTotals(actor.businessId, {});
  const byId = new Map(totals.map((row) => [row.accountId, row]));
  return accounts.map((row) => {
    const total = byId.get(row.accountId);
    return { ...row, balance: normalBalance("ASSET", total?.debit ?? ZERO, total?.credit ?? ZERO) };
  });
}

/** A payment method belongs to one active account, so postings always know where money went. */
async function releaseMethods(
  tx: Prisma.TransactionClient,
  businessId: string,
  methods: PaymentMethod[],
  exceptId?: string,
) {
  if (methods.length === 0) return;
  const others = await tx.paymentAccount.findMany({
    where: { businessId, ...(exceptId ? { id: { not: exceptId } } : {}), methods: { hasSome: methods } },
  });
  for (const other of others) {
    await tx.paymentAccount.update({
      where: { id: other.id },
      data: { methods: other.methods.filter((method) => !methods.includes(method)) },
    });
  }
}

async function nextAssetCode(tx: Prisma.TransactionClient, businessId: string) {
  const codes = new Set(
    (await tx.ledgerAccount.findMany({ where: { businessId }, select: { code: true } })).map((row) => row.code),
  );
  for (let code = 1030; code < 1100; code += 1) if (!codes.has(String(code))) return String(code);
  return `1099-${codes.size}`;
}

export async function createPaymentAccount(actor: AccountingActor, input: CreatePaymentAccountInput) {
  await ensureLedger(prisma, actor.businessId);
  return prisma.$transaction(async (tx) => {
    const taken = await tx.paymentAccount.findFirst({ where: { businessId: actor.businessId, name: input.name } });
    if (taken) throw conflict(`A payment account called ${input.name} already exists`);
    let accountId = input.accountId;
    if (accountId) {
      const account = await tx.ledgerAccount.findFirst({ where: { id: accountId, businessId: actor.businessId } });
      if (!account) throw notFound("Account not found");
      if (account.type !== "ASSET" || account.status !== "ACTIVE") throw conflict("Choose an active asset account");
    } else {
      const created = await tx.ledgerAccount.create({
        data: {
          businessId: actor.businessId,
          code: await nextAssetCode(tx, actor.businessId),
          name: input.name,
          type: "ASSET",
        },
      });
      accountId = created.id;
    }
    await releaseMethods(tx, actor.businessId, input.methods);
    const row = await tx.paymentAccount.create({
      data: { businessId: actor.businessId, name: input.name, type: input.type, accountId, methods: input.methods },
      include: { account: true },
    });
    await audit(actor, "payment_account.create", "PaymentAccount", row.id, { methods: input.methods }, tx);
    return { ...row, balance: ZERO };
  });
}

export async function updatePaymentAccount(actor: AccountingActor, id: string, input: UpdatePaymentAccountInput) {
  return prisma.$transaction(async (tx) => {
    const row = await tx.paymentAccount.findFirst({ where: { id, businessId: actor.businessId } });
    if (!row) throw notFound("Payment account not found");
    if (input.name && input.name !== row.name) {
      const taken = await tx.paymentAccount.findFirst({ where: { businessId: actor.businessId, name: input.name } });
      if (taken) throw conflict(`A payment account called ${input.name} already exists`);
    }
    if (input.methods) await releaseMethods(tx, actor.businessId, input.methods, row.id);
    const updated = await tx.paymentAccount.update({
      where: { id: row.id },
      data: {
        name: input.name,
        methods: input.status === "ARCHIVED" ? [] : input.methods,
        status: input.status,
      },
      include: { account: true },
    });
    await audit(actor, "payment_account.update", "PaymentAccount", row.id, { ...input }, tx);
    return updated;
  });
}

// ------------------------------------------------------------------- periods

export async function listPeriods(actor: AccountingActor) {
  const periods = await prisma.accountingPeriod.findMany({
    where: { businessId: actor.businessId },
    include: { _count: { select: { entries: true } } },
    orderBy: { startsAt: "desc" },
  });
  return periods;
}

/**
 * Closes a month. The ledger is brought up to date first; a month with
 * drafts, documents that failed to post, or an earlier open month stays open.
 */
export async function closePeriod(actor: AccountingActor, id: string) {
  const period = await prisma.accountingPeriod.findFirst({ where: { id, businessId: actor.businessId } });
  if (!period) throw notFound("Accounting period not found");
  if (period.status === "CLOSED") throw conflict("This period is already closed");
  const sync = await syncLedger(actor);
  if (sync.failed.length > 0) {
    throw conflict(`${sync.failed.length} document(s) could not be posted. Fix them before closing the period.`);
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "accounting_periods" WHERE "id" = ${period.id}::uuid FOR UPDATE`;
    const earlierOpen = await tx.accountingPeriod.count({
      where: { businessId: actor.businessId, status: "OPEN", startsAt: { lt: period.startsAt } },
    });
    if (earlierOpen > 0) throw conflict("Close the earlier periods first");
    const drafts = await tx.journalEntry.count({
      where: { businessId: actor.businessId, status: "DRAFT", entryDate: { gte: period.startsAt, lt: period.endsAt } },
    });
    if (drafts > 0) throw conflict(`Post or delete the ${drafts} draft journal(s) dated in this period first`);
    const closed = await tx.accountingPeriod.update({
      where: { id: period.id },
      data: { status: "CLOSED", closedAt: new Date(), closedById: actor.userId },
      include: { _count: { select: { entries: true } } },
    });
    await audit(actor, "accounting_period.close", "AccountingPeriod", period.id, { name: period.name }, tx);
    return closed;
  });
}

/** Reopens the most recently closed period. Only someone who manages settings may. */
export async function reopenPeriod(actor: AccountingActor, id: string) {
  if (!actor.permissions.includes("settings.manage")) throw forbidden("Only the owner or an admin can reopen a period");
  return prisma.$transaction(async (tx) => {
    const period = await tx.accountingPeriod.findFirst({ where: { id, businessId: actor.businessId } });
    if (!period) throw notFound("Accounting period not found");
    if (period.status !== "CLOSED") throw conflict("This period is open");
    const laterClosed = await tx.accountingPeriod.count({
      where: { businessId: actor.businessId, status: "CLOSED", startsAt: { gt: period.startsAt } },
    });
    if (laterClosed > 0) throw conflict("Reopen the later periods first");
    const reopened = await tx.accountingPeriod.update({
      where: { id: period.id },
      data: { status: "OPEN", closedAt: null, closedById: null },
      include: { _count: { select: { entries: true } } },
    });
    await audit(actor, "accounting_period.reopen", "AccountingPeriod", period.id, { name: period.name }, tx);
    return reopened;
  });
}

// ------------------------------------------------------------------ journals

export function listEntries(
  actor: AccountingActor,
  filter: {
    status?: JournalStatus;
    source?: JournalSource;
    accountId?: string;
    from?: Date;
    to?: Date;
    search?: string;
  },
  skip: number,
  take: number,
) {
  const where: Prisma.JournalEntryWhereInput = {
    businessId: actor.businessId,
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.source ? { source: filter.source } : {}),
    ...(filter.accountId ? { lines: { some: { accountId: filter.accountId } } } : {}),
    ...(filter.from || filter.to
      ? { entryDate: { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lt: filter.to } : {}) } }
      : {}),
    ...(filter.search
      ? {
          OR: [
            { entryNumber: { contains: filter.search, mode: "insensitive" } },
            { memo: { contains: filter.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  return Promise.all([
    prisma.journalEntry.findMany({
      where,
      include: entryInclude,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip,
      take,
    }),
    prisma.journalEntry.count({ where }),
  ]);
}

export async function getEntry(actor: AccountingActor, id: string) {
  const entry = await prisma.journalEntry.findFirst({
    where: { id, businessId: actor.businessId },
    include: entryInclude,
  });
  if (!entry) throw notFound("Journal entry not found");
  return entry;
}

async function draftLines(tx: Prisma.TransactionClient, businessId: string, input: JournalDraftInput) {
  const ids = [...new Set(input.lines.map((line) => line.accountId))];
  const accounts = await tx.ledgerAccount.findMany({ where: { businessId, id: { in: ids } } });
  if (accounts.length !== ids.length) throw notFound("Account not found");
  const archived = accounts.find((account) => account.status !== "ACTIVE");
  if (archived) throw conflict(`${archived.name} is archived`);
  try {
    return normaliseLines(
      input.lines.map((line) => ({
        accountId: line.accountId,
        debit: new Prisma.Decimal(line.debit),
        credit: new Prisma.Decimal(line.credit),
        description: line.description ?? null,
      })),
    );
  } catch (error) {
    if (error instanceof UnbalancedEntryError) throw conflict(error.message);
    throw error;
  }
}

async function writeDraftLines(
  tx: Prisma.TransactionClient,
  businessId: string,
  entryId: string,
  lines: Awaited<ReturnType<typeof draftLines>>["lines"],
) {
  await tx.journalLine.deleteMany({ where: { entryId } });
  await tx.journalLine.createMany({
    data: lines.map((line, index) => ({
      businessId,
      entryId,
      lineNo: index + 1,
      accountId: line.accountId,
      debit: line.debit,
      credit: line.credit,
      description: line.description ?? null,
    })),
  });
}

export async function createDraft(actor: AccountingActor, input: JournalDraftInput) {
  await ensureLedger(prisma, actor.businessId);
  return prisma.$transaction(async (tx) => {
    const { lines, totalDebit, totalCredit } = await draftLines(tx, actor.businessId, input);
    if (lines.length < 2) throw conflict("A journal needs at least two lines");
    const entry = await tx.journalEntry.create({
      data: {
        businessId: actor.businessId,
        entryDate: input.entryDate,
        source: "MANUAL",
        memo: input.memo ?? null,
        totalDebit,
        totalCredit,
        createdById: actor.userId,
      },
    });
    await writeDraftLines(tx, actor.businessId, entry.id, lines);
    await audit(actor, "journal.draft", "JournalEntry", entry.id, undefined, tx);
    return tx.journalEntry.findUniqueOrThrow({ where: { id: entry.id }, include: entryInclude });
  });
}

async function lockDraft(tx: Prisma.TransactionClient, businessId: string, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "journal_entries" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const entry = await tx.journalEntry.findFirst({ where: { id, businessId } });
  if (!entry) throw notFound("Journal entry not found");
  if (entry.status !== "DRAFT") throw conflict("A posted journal cannot be changed; reverse it instead");
  return entry;
}

export async function updateDraft(actor: AccountingActor, id: string, input: JournalDraftInput) {
  return prisma.$transaction(async (tx) => {
    const entry = await lockDraft(tx, actor.businessId, id);
    const { lines, totalDebit, totalCredit } = await draftLines(tx, actor.businessId, input);
    if (lines.length < 2) throw conflict("A journal needs at least two lines");
    await writeDraftLines(tx, actor.businessId, entry.id, lines);
    await tx.journalEntry.update({
      where: { id: entry.id },
      data: { entryDate: input.entryDate, memo: input.memo ?? null, totalDebit, totalCredit },
    });
    await audit(actor, "journal.update", "JournalEntry", entry.id, undefined, tx);
    return tx.journalEntry.findUniqueOrThrow({ where: { id: entry.id }, include: entryInclude });
  });
}

export async function deleteDraft(actor: AccountingActor, id: string) {
  await prisma.$transaction(async (tx) => {
    const entry = await lockDraft(tx, actor.businessId, id);
    await tx.journalEntry.delete({ where: { id: entry.id } });
    await audit(actor, "journal.delete_draft", "JournalEntry", entry.id, undefined, tx);
  });
}

/** Posts a draft into its own month; a closed month refuses it. */
export async function postDraft(actor: AccountingActor, id: string) {
  const timeZone = await timeZoneOf(actor.businessId);
  return prisma.$transaction(async (tx) => {
    const entry = await lockDraft(tx, actor.businessId, id);
    const { period, entryDate } = await postingPeriod(tx, actor.businessId, entry.entryDate, timeZone);
    if (entryDate.getTime() !== entry.entryDate.getTime()) {
      throw conflict(`The ${period.name} books are closed for this date. Date the journal in an open period.`);
    }
    const key = `seq:JE:${actor.businessId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    const count = await tx.journalEntry.count({ where: { businessId: actor.businessId, entryNumber: { not: null } } });
    await tx.journalEntry.update({
      where: { id: entry.id },
      data: {
        status: "POSTED",
        periodId: period.id,
        entryNumber: `JE-${String(count + 1).padStart(6, "0")}`,
        postedAt: new Date(),
        postedById: actor.userId,
      },
    });
    await audit(actor, "journal.post", "JournalEntry", entry.id, undefined, tx);
    return tx.journalEntry.findUniqueOrThrow({ where: { id: entry.id }, include: entryInclude });
  });
}

export async function reverse(actor: AccountingActor, id: string, input: { entryDate?: Date; memo?: string }) {
  const timeZone = await timeZoneOf(actor.businessId);
  return prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.findFirst({ where: { id, businessId: actor.businessId } });
    if (!entry) throw notFound("Journal entry not found");
    if (entry.source === "EXPENSE" || entry.source === "CASH_DRAWER") {
      throw conflict("This entry follows its document. Change the expense or drawer count instead.");
    }
    let reversal;
    try {
      reversal = await reverseEntry(tx, {
        businessId: actor.businessId,
        timeZone,
        entryId: entry.id,
        date: input.entryDate,
        memo: input.memo,
        userId: actor.userId,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) throw error;
      if (error instanceof Error) throw conflict(error.message);
      throw error;
    }
    if (!reversal) throw conflict("Nothing to reverse");
    await audit(actor, "journal.reverse", "JournalEntry", entry.id, { reversalId: reversal.id }, tx);
    return tx.journalEntry.findUniqueOrThrow({ where: { id: reversal.id }, include: entryInclude });
  });
}

// ------------------------------------------------------------------- reports

export async function trialBalance(actor: AccountingActor, asOf?: string) {
  const timeZone = await timeZoneOf(actor.businessId);
  const { asOf: day, end } = asOfEnd(asOf, timeZone);
  const totals = (await accountTotals(actor.businessId, { end })).filter(
    (row) => !row.debit.isZero() || !row.credit.isZero(),
  );
  const rows = totals.map((row) => {
    const net = row.debit.minus(row.credit);
    return { ...row, debit: net.gt(0) ? net : ZERO, credit: net.lt(0) ? net.negated() : ZERO };
  });
  const totalDebit = rows.reduce((sum, row) => sum.plus(row.debit), ZERO);
  const totalCredit = rows.reduce((sum, row) => sum.plus(row.credit), ZERO);
  return { asOf: day, rows, totalDebit, totalCredit, balanced: totalDebit.eq(totalCredit) };
}

export async function generalLedger(actor: AccountingActor, accountId: string, period: { from?: string; to?: string }) {
  const account = await prisma.ledgerAccount.findFirst({ where: { id: accountId, businessId: actor.businessId } });
  if (!account) throw notFound("Account not found");
  const timeZone = await timeZoneOf(actor.businessId);
  const { from, to, start, end } = dayRange({ ...period, timeZone });
  const [before, lines] = await Promise.all([
    prisma.journalLine.aggregate({
      where: { accountId: account.id, entry: { status: "POSTED", entryDate: { lt: start } } },
      _sum: { debit: true, credit: true },
    }),
    prisma.journalLine.findMany({
      where: { accountId: account.id, entry: { status: "POSTED", entryDate: { gte: start, lt: end } } },
      include: { entry: { select: { id: true, entryNumber: true, entryDate: true, source: true, memo: true } } },
      orderBy: [{ entry: { entryDate: "asc" } }, { entry: { entryNumber: "asc" } }, { lineNo: "asc" }],
    }),
  ]);
  const opening = normalBalance(account.type, before._sum.debit ?? ZERO, before._sum.credit ?? ZERO);
  let balance = opening;
  const rows = lines.map((line) => {
    balance = balance.plus(normalBalance(account.type, line.debit, line.credit));
    return { line, balance };
  });
  return { account, from, to, opening, closing: balance, rows };
}

export async function profitAndLossReport(actor: AccountingActor, period: { from?: string; to?: string }) {
  const timeZone = await timeZoneOf(actor.businessId);
  const { from, to, start, end } = dayRange({ ...period, timeZone });
  return { from, to, ...profitAndLoss(await accountTotals(actor.businessId, { start, end })) };
}

export async function balanceSheetReport(actor: AccountingActor, asOf?: string) {
  const timeZone = await timeZoneOf(actor.businessId);
  const { asOf: day, end } = asOfEnd(asOf, timeZone);
  return { asOf: day, ...balanceSheet(await accountTotals(actor.businessId, { end })) };
}

/** Accounts that hold money: the system cash accounts and every payment account's. */
async function cashAccountIds(businessId: string) {
  const [system, linked] = await Promise.all([
    prisma.ledgerAccount.findMany({
      where: { businessId, systemKey: { in: ["CASH", "BANK", "MOBILE_MONEY"] } },
      select: { id: true },
    }),
    prisma.paymentAccount.findMany({ where: { businessId }, select: { accountId: true } }),
  ]);
  return [...new Set([...system.map((row) => row.id), ...linked.map((row) => row.accountId)])];
}

/** Direct-method cash flow: money in and out of cash accounts, grouped by what moved it. */
export async function cashFlowReport(actor: AccountingActor, period: { from?: string; to?: string }) {
  const timeZone = await timeZoneOf(actor.businessId);
  const { from, to, start, end } = dayRange({ ...period, timeZone });
  const ids = await cashAccountIds(actor.businessId);
  const [before, lines] = await Promise.all([
    prisma.journalLine.aggregate({
      where: { accountId: { in: ids }, entry: { status: "POSTED", entryDate: { lt: start } } },
      _sum: { debit: true, credit: true },
    }),
    prisma.journalLine.findMany({
      where: { accountId: { in: ids }, entry: { status: "POSTED", entryDate: { gte: start, lt: end } } },
      select: { debit: true, credit: true, entry: { select: { source: true } } },
    }),
  ]);
  const inflows = new Map<string, Prisma.Decimal>();
  const outflows = new Map<string, Prisma.Decimal>();
  for (const line of lines) {
    const key = line.entry.source;
    if (line.debit.gt(0)) inflows.set(key, (inflows.get(key) ?? ZERO).plus(line.debit));
    if (line.credit.gt(0)) outflows.set(key, (outflows.get(key) ?? ZERO).plus(line.credit));
  }
  const opening = (before._sum.debit ?? ZERO).minus(before._sum.credit ?? ZERO);
  const totalIn = [...inflows.values()].reduce((sum, value) => sum.plus(value), ZERO);
  const totalOut = [...outflows.values()].reduce((sum, value) => sum.plus(value), ZERO);
  const net = totalIn.minus(totalOut);
  return {
    from,
    to,
    opening,
    inflows: [...inflows.entries()].map(([key, amount]) => ({ key, amount })),
    outflows: [...outflows.entries()].map(([key, amount]) => ({ key, amount })),
    net,
    closing: opening.plus(net),
  };
}

/**
 * Checks the ledger against the records it is built from (blueprint 13.3:
 * reports derived from valid posted records). Each control account must
 * equal its sub-ledger.
 */
export async function ledgerHealth(actor: AccountingActor) {
  await syncLedger(actor);
  const businessId = actor.businessId;
  const [totals, receivables, payables, layers, pending] = await Promise.all([
    accountTotals(businessId, {}),
    prisma.invoice.aggregate({ where: { businessId, status: { not: "VOID" } }, _sum: { amountDue: true } }),
    prisma.purchase.aggregate({ where: { businessId, status: { not: "CANCELLED" } }, _sum: { amountDue: true } }),
    prisma.inventoryValuationLayer.aggregate({ where: { businessId }, _sum: { remainingValue: true } }),
    pendingDocumentCount(prisma, businessId),
  ]);
  const byKey = (key: string) => totals.find((row) => row.systemKey === key);
  const balanceOf = (key: string) => {
    const row = byKey(key);
    return row ? normalBalance(row.type, row.debit, row.credit) : ZERO;
  };
  const debit = totals.reduce((sum, row) => sum.plus(row.debit), ZERO);
  const credit = totals.reduce((sum, row) => sum.plus(row.credit), ZERO);
  const check = (key: string, ledger: Prisma.Decimal, subledger: Prisma.Decimal, tolerance = ZERO) => {
    const difference = ledger.minus(subledger);
    return { key, ok: difference.abs().lte(tolerance), ledger, subledger, difference };
  };
  const inventory = (layers._sum.remainingValue ?? ZERO).toDecimalPlaces(2);
  return {
    checkedAt: new Date(),
    pending,
    checks: [
      check("LEDGER_BALANCED", debit, credit),
      check("RECEIVABLES", balanceOf("ACCOUNTS_RECEIVABLE"), receivables._sum.amountDue ?? ZERO),
      check("PAYABLES", balanceOf("ACCOUNTS_PAYABLE"), payables._sum.amountDue ?? ZERO),
      // Cost layers keep 4 decimals; the ledger keeps cents per movement.
      check("INVENTORY", balanceOf("INVENTORY"), inventory, new Prisma.Decimal("0.50")),
      check("PENDING_DOCUMENTS", new Prisma.Decimal(pending), ZERO),
    ],
  };
}
