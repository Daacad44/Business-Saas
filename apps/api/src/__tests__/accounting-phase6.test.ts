import {
  monthStart,
  nextMonthStart,
  normaliseLines,
  postPendingDocuments,
  UnbalancedEntryError,
} from "@daljir/database";
import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { balanceSheet, dayRange, normalBalance, profitAndLoss } from "../modules/accounting/domain/ledger-math.js";
import { createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";
import { createProduct, setStock } from "./sales-test-helpers.js";

const app = createApp();
const D = (value: number | string) => new Prisma.Decimal(value);
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

describe("accounting rules", () => {
  it("nets, rounds and refuses unbalanced lines", () => {
    const { lines, totalDebit } = normaliseLines([
      { accountId: "a", debit: D("10.004") },
      { accountId: "b", credit: D("10") },
      { accountId: "c", debit: D(0), credit: D(0) },
    ]);
    expect(lines).toHaveLength(2);
    expect(totalDebit.toFixed(2)).toBe("10.00");
    expect(() =>
      normaliseLines([
        { accountId: "a", debit: D(5) },
        { accountId: "b", credit: D(4) },
      ]),
    ).toThrow(UnbalancedEntryError);
  });

  it("puts balances on the normal side and builds the statements", () => {
    expect(normalBalance("ASSET", D(10), D(3)).toFixed(2)).toBe("7.00");
    expect(normalBalance("INCOME", D(2), D(12)).toFixed(2)).toBe("10.00");
    const row = (
      type: "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE",
      key: string | null,
      debit: number,
      credit: number,
    ) => ({
      accountId: key ?? type,
      code: key ?? type,
      name: key ?? type,
      type,
      systemKey: key,
      debit: D(debit),
      credit: D(credit),
    });
    const totals = [
      row("ASSET", "CASH", 130, 30),
      row("LIABILITY", "ACCOUNTS_PAYABLE", 0, 20),
      row("EQUITY", "OPENING_BALANCE", 0, 40),
      row("INCOME", "SALES", 0, 100),
      row("EXPENSE", "COGS", 40, 0),
      row("EXPENSE", "GENERAL_EXPENSES", 20, 0),
    ];
    const pnl = profitAndLoss(totals);
    expect(pnl.grossProfit.toFixed(2)).toBe("60.00");
    expect(pnl.netProfit.toFixed(2)).toBe("40.00");
    const sheet = balanceSheet(totals);
    expect(sheet.assets.total.toFixed(2)).toBe("100.00");
    expect(sheet.currentEarnings.toFixed(2)).toBe("40.00");
    expect(sheet.balanced).toBe(true);
  });

  it("reads months and days in the business's time zone", () => {
    const start = monthStart(new Date("2026-12-31T22:30:00Z"), "Africa/Mogadishu");
    expect(start.toISOString()).toBe("2026-12-31T21:00:00.000Z");
    expect(nextMonthStart(start, "Africa/Mogadishu").toISOString()).toBe("2027-01-31T21:00:00.000Z");
    expect(dayRange({ from: "2026-12-01", to: "2026-12-25", timeZone: "Africa/Mogadishu" }).end.toISOString()).toBe(
      "2026-12-25T21:00:00.000Z",
    );
  });
});

async function busyDay(label: string) {
  const owner = await registerAndOnboard(app, label);
  const product = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00", costPrice: "4.00" });
  await setStock({
    businessId: owner.businessId,
    warehouseId: owner.warehouseId,
    productId: product.id,
    quantity: "50",
    userId: owner.userId,
  });
  const customer = await owner.agent.post("/api/v1/customers").send({ fullName: "Ledger Buyer", creditLimit: 500 });
  const cash = await owner.agent.post("/api/v1/sales").send({
    branchId: owner.branchId,
    warehouseId: owner.warehouseId,
    type: "CASH",
    customerId: customer.body.data.id,
    items: [{ productId: product.id, quantity: 2 }],
  });
  const credit = await owner.agent.post("/api/v1/sales").send({
    branchId: owner.branchId,
    warehouseId: owner.warehouseId,
    type: "CREDIT",
    customerId: customer.body.data.id,
    dueDate: inDays(30),
    items: [{ productId: product.id, quantity: 3 }],
  });
  await owner.agent.post(`/api/v1/debts/${credit.body.data.debt.id}/payments`).send({ amount: 10, method: "ZAAD" });
  await owner.agent
    .post(`/api/v1/sales/${cash.body.data.id}/return`)
    .send({ items: [{ saleItemId: cash.body.data.items[0].id, quantity: 1 }] });

  const supplier = await owner.agent.post("/api/v1/suppliers").send({ name: "Ledger Supplier" });
  const receipt = await owner.agent.post("/api/v1/purchases").send({
    supplierId: supplier.body.data.id,
    warehouseId: owner.warehouseId,
    items: [{ productId: product.id, quantity: 10, unitCost: 5 }],
  });
  await owner.agent
    .post(`/api/v1/suppliers/${supplier.body.data.id}/payments`)
    .send({ amount: 20, method: "EVC_PLUS" });
  await owner.agent
    .post(`/api/v1/purchases/${receipt.body.data.id}/returns`)
    .send({ items: [{ purchaseItemId: receipt.body.data.items[0].id, quantity: 1 }] });
  const bill = await owner.agent.post("/api/v1/supplier-invoices").send({
    purchaseId: receipt.body.data.id,
    invoiceNumber: `LS-${Date.now()}`,
    invoiceDate: new Date().toISOString(),
    billedAmount: 53,
  });
  await owner.agent.post(`/api/v1/supplier-invoices/${bill.body.data.id}/approve`).send({});

  const category = await owner.agent.post("/api/v1/expense-categories").send({ name: `Rent ${Date.now()}` });
  const expense = await owner.agent
    .post("/api/v1/expenses")
    .send({ categoryId: category.body.data.id, amount: 15, description: "Shop rent", method: "CASH" });
  return { owner, product, customer, supplier, expense, category };
}

describe("Posting engine", () => {
  it("posts every document once, and the ledger agrees with every sub-ledger", async () => {
    const { owner, expense } = await busyDay("LedgerDay");

    const health = await owner.agent.get("/api/v1/accounting/health");
    expect(health.status).toBe(200);
    for (const check of health.body.data.checks) expect(check, check.key).toMatchObject({ ok: true });

    const tb = await owner.agent.get("/api/v1/accounting/reports/trial-balance");
    expect(tb.body.data.balanced).toBe(true);
    const sheet = await owner.agent.get("/api/v1/accounting/reports/balance-sheet");
    expect(sheet.body.data.balanced).toBe(true);

    const pnl = await owner.agent.get("/api/v1/accounting/reports/profit-and-loss");
    const income = Object.fromEntries(
      pnl.body.data.income.rows.map((row: { name: string; amount: string }) => [row.name, row.amount]),
    );
    expect(income["Sales"]).toBe("50.00");
    expect(income["Sales returns and allowances"]).toBe("-10.00");
    // 2 + 3 sold, 1 returned, at the 4.00 opening cost.
    expect(pnl.body.data.costOfSales.total).toBe("16.00");

    // Running again posts nothing new.
    const before = await prisma.journalEntry.count({ where: { businessId: owner.businessId } });
    const again = await postPendingDocuments(prisma, { businessId: owner.businessId });
    expect(again).toMatchObject({ posted: 0, reversed: 0, failed: [] });
    expect(await prisma.journalEntry.count({ where: { businessId: owner.businessId } })).toBe(before);

    // Editing an expense reverses its entry and posts the new amount.
    await owner.agent.patch(`/api/v1/expenses/${expense.body.data.id}`).send({ amount: 12 });
    const after = await postPendingDocuments(prisma, { businessId: owner.businessId });
    expect(after).toMatchObject({ posted: 1, reversed: 1 });
    const expenseLines = await prisma.journalLine.aggregate({
      where: { businessId: owner.businessId, entry: { status: "POSTED" }, account: { systemKey: "GENERAL_EXPENSES" } },
      _sum: { debit: true, credit: true },
    });
    expect((expenseLines._sum.debit ?? D(0)).minus(expenseLines._sum.credit ?? D(0)).toFixed(2)).toBe("12.00");

    // Mobile money got the ZAAD collection, less the EVC supplier payment.
    const accounts = await owner.agent.get("/api/v1/accounting/payment-accounts");
    const mobile = accounts.body.data.find((row: { type: string }) => row.type === "MOBILE_MONEY");
    expect(mobile.balance).toBe("-10.00");
  });

  it("is enforced by the database: posted entries never change, and must balance", async () => {
    const { owner } = await busyDay("LedgerDb");
    await owner.agent.post("/api/v1/accounting/sync");
    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { businessId: owner.businessId, status: "POSTED" },
      include: { lines: true },
    });
    await expect(prisma.journalEntry.update({ where: { id: entry.id }, data: { memo: "edited" } })).rejects.toThrow();
    await expect(
      prisma.journalLine.update({ where: { id: entry.lines[0]!.id }, data: { debit: D("999") } }),
    ).rejects.toThrow();
    await expect(prisma.journalEntry.delete({ where: { id: entry.id } })).rejects.toThrow();

    const account = await prisma.ledgerAccount.findFirstOrThrow({
      where: { businessId: owner.businessId, systemKey: "CASH" },
    });
    const draft = await prisma.journalEntry.create({
      data: {
        businessId: owner.businessId,
        entryDate: new Date(),
        source: "MANUAL",
        totalDebit: D(5),
        totalCredit: D(5),
      },
    });
    await prisma.journalLine.create({
      data: { businessId: owner.businessId, entryId: draft.id, lineNo: 1, accountId: account.id, debit: D(5) },
    });
    await expect(
      prisma.journalEntry.update({
        where: { id: draft.id },
        data: { status: "POSTED", entryNumber: "JE-X", postedAt: new Date() },
      }),
    ).rejects.toThrow(/does not balance/);
    await expect(
      prisma.journalLine.create({
        data: {
          businessId: owner.businessId,
          entryId: draft.id,
          lineNo: 2,
          accountId: account.id,
          debit: D(1),
          credit: D(1),
        },
      }),
    ).rejects.toThrow();
  });
});

describe("Manual journals and periods", () => {
  it("drafts, posts and reverses; a closed month accepts nothing new", async () => {
    const owner = await registerAndOnboard(app, "LedgerManual");
    const accounts = await owner.agent.get("/api/v1/accounting/accounts");
    const byKey = (key: string) =>
      accounts.body.data.find((row: { systemKey: string }) => row.systemKey === key).id as string;

    const unbalanced = await owner.agent.post("/api/v1/accounting/journals").send({
      entryDate: new Date().toISOString(),
      lines: [
        { accountId: byKey("BANK"), debit: 100 },
        { accountId: byKey("OWNER_EQUITY"), credit: 90 },
      ],
    });
    expect(unbalanced.status).toBe(400);

    const draft = await owner.agent.post("/api/v1/accounting/journals").send({
      entryDate: new Date().toISOString(),
      memo: "Owner puts money in the bank",
      lines: [
        { accountId: byKey("BANK"), debit: 1000 },
        { accountId: byKey("OWNER_EQUITY"), credit: 1000 },
      ],
    });
    expect(draft.status).toBe(201);
    expect(draft.body.data.status).toBe("DRAFT");
    expect(draft.body.data.entryNumber).toBeNull();

    const posted = await owner.agent.post(`/api/v1/accounting/journals/${draft.body.data.id}/post`).send({});
    expect(posted.body.data.status).toBe("POSTED");
    expect(posted.body.data.entryNumber).toMatch(/^JE-/);
    const edit = await owner.agent.put(`/api/v1/accounting/journals/${draft.body.data.id}`).send({
      entryDate: new Date().toISOString(),
      lines: [
        { accountId: byKey("BANK"), debit: 1 },
        { accountId: byKey("OWNER_EQUITY"), credit: 1 },
      ],
    });
    expect(edit.status).toBe(409);

    const reversal = await owner.agent.post(`/api/v1/accounting/journals/${draft.body.data.id}/reverse`).send({});
    expect(reversal.status).toBe(201);
    expect(reversal.body.data.source).toBe("REVERSAL");
    expect(reversal.body.data.lines[0].credit).toBe("1000.00");
    expect((await owner.agent.post(`/api/v1/accounting/journals/${draft.body.data.id}/reverse`).send({})).status).toBe(
      409,
    );
    expect(
      (await owner.agent.post(`/api/v1/accounting/journals/${reversal.body.data.id}/reverse`).send({})).status,
    ).toBe(409);

    // A draft blocks closing; deleting it unblocks.
    const another = await owner.agent.post("/api/v1/accounting/journals").send({
      entryDate: new Date().toISOString(),
      lines: [
        { accountId: byKey("CASH"), debit: 5 },
        { accountId: byKey("OWNER_EQUITY"), credit: 5 },
      ],
    });
    const periods = await owner.agent.get("/api/v1/accounting/periods");
    const current = periods.body.data[0];
    expect((await owner.agent.post(`/api/v1/accounting/periods/${current.id}/close`).send({})).status).toBe(409);
    await owner.agent.delete(`/api/v1/accounting/journals/${another.body.data.id}`);
    const closed = await owner.agent.post(`/api/v1/accounting/periods/${current.id}/close`).send({});
    expect(closed.body.data.status).toBe("CLOSED");

    // Nothing new can be dated in the closed month.
    const late = await owner.agent.post("/api/v1/accounting/journals").send({
      entryDate: new Date().toISOString(),
      lines: [
        { accountId: byKey("CASH"), debit: 5 },
        { accountId: byKey("OWNER_EQUITY"), credit: 5 },
      ],
    });
    expect((await owner.agent.post(`/api/v1/accounting/journals/${late.body.data.id}/post`).send({})).status).toBe(409);

    // A sale made today goes to the next open month, with a note.
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "7.00" });
    await prisma.product.update({ where: { id: product.id }, data: { trackStock: false } });
    const sale = await owner.agent.post("/api/v1/sales").send({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      type: "CASH",
      items: [{ productId: product.id, quantity: 1 }],
    });
    await owner.agent.post("/api/v1/accounting/sync");
    const saleEntry = await prisma.journalEntry.findFirstOrThrow({ where: { sourceId: sale.body.data.id } });
    expect(saleEntry.entryDate.toISOString()).toBe(current.endsAt);
    expect(saleEntry.memo).toMatch(/next open period/);

    const reopened = await owner.agent.post(`/api/v1/accounting/periods/${current.id}/reopen`).send({});
    expect(reopened.body.data.status).toBe("OPEN");
  });

  it("keeps the books to people allowed to see them, per business", async () => {
    const owner = await registerAndOnboard(app, "LedgerAccess");
    const other = await registerAndOnboard(app, "LedgerAccessOther");
    const cashier = await createLimitedMember(app, owner, "LedgerCashier", ["sales.create", "sales.read"]);
    const accountant = await createLimitedMember(app, owner, "LedgerAccountant", [
      "accounting.read",
      "accounting.manage",
    ]);
    expect((await cashier.agent.get("/api/v1/accounting/accounts")).status).toBe(403);
    expect((await accountant.agent.get("/api/v1/accounting/reports/trial-balance")).status).toBe(200);

    const accounts = await owner.agent.get("/api/v1/accounting/accounts");
    const cashId = accounts.body.data.find((row: { systemKey: string }) => row.systemKey === "CASH").id;
    expect((await other.agent.get(`/api/v1/accounting/accounts/${cashId}/ledger`)).status).toBe(404);
    // The accountant manages journals but cannot reopen a closed month.
    const periods = await owner.agent.get("/api/v1/accounting/periods");
    if (periods.body.data[0]) {
      await owner.agent.post(`/api/v1/accounting/periods/${periods.body.data[0].id}/close`).send({});
      expect(
        (await accountant.agent.post(`/api/v1/accounting/periods/${periods.body.data[0].id}/reopen`).send({})).status,
      ).toBe(403);
    }
    // System accounts cannot be archived.
    expect((await owner.agent.patch(`/api/v1/accounting/accounts/${cashId}`).send({ status: "ARCHIVED" })).status).toBe(
      409,
    );
  });
});
