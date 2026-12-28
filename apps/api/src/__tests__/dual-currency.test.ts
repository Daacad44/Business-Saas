import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { askFor, changeIn, toBase } from "../modules/currency/domain/currency.js";
import { Prisma } from "@prisma/client";
import { createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";
import { createProduct, setStock } from "./sales-test-helpers.js";

const app = createApp();
const D = (value: string | number) => new Prisma.Decimal(value);
const txId = () => `tx-${randomUUID()}`;
type Owner = Awaited<ReturnType<typeof registerAndOnboard>>;

async function till(label: string) {
  const owner = await registerAndOnboard(app, label);
  const product = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00", costPrice: "4.00" });
  await setStock({
    businessId: owner.businessId,
    warehouseId: owner.warehouseId,
    productId: product.id,
    quantity: "50",
    userId: owner.userId,
  });
  const terminal = await owner.agent
    .post("/api/v1/pos/terminals")
    .send({ name: "Till 1", code: "T1", branchId: owner.branchId, warehouseId: owner.warehouseId });
  const session = await owner.agent
    .post("/api/v1/pos/sessions")
    .send({ terminalId: terminal.body.data.id, openingFloat: 0 });
  expect(session.status).toBe(201);
  return { owner, product, sessionId: session.body.data.id as string };
}

function shillings(owner: Owner, rate: number, roundingStep = 1000) {
  return owner.agent.put("/api/v1/currency").send({ secondCurrency: "SOS", rate, roundingStep });
}

/** Three items at $10: a $30 sale. */
function sale(sessionId: string, productId: string, tenders: Array<Record<string, unknown>>) {
  return {
    sessionId,
    clientTransactionId: txId(),
    items: [{ productId, quantity: 3, unitPrice: 10 }],
    tenders,
  };
}

describe("Second currency: the arithmetic", () => {
  it("converts to the cent, asks for whole notes rounded up, and gives change to the nearest note", () => {
    expect(toBase(D(850000), D(27500)).toFixed(2)).toBe("30.91");
    expect(askFor(D("56.37"), D(27000), D(1000)).toFixed(0)).toBe("1522000");
    // Asking for the rounded-up amount always covers the total.
    expect(toBase(D(1522000), D(27000)).gte(D("56.37"))).toBe(true);
    expect(changeIn(D("0.91"), D(27500), D(1000)).toFixed(0)).toBe("25000");
    expect(changeIn(D("3.63"), D(27000), D(500)).toFixed(0)).toBe("98000");
  });
});

describe("Second currency at the till", () => {
  it("is set by the owner, keeps a history of rates, and is not the main currency", async () => {
    const { owner } = await till("CurSet");
    const none = await owner.agent.get("/api/v1/currency");
    expect(none.body.data).toMatchObject({ baseCurrency: "USD", secondCurrency: null, rate: null });

    const set = await shillings(owner, 27000);
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body.data).toMatchObject({ secondCurrency: "SOS", rate: "27000", roundingStep: "1000.00" });
    await shillings(owner, 27000);
    await shillings(owner, 27500);
    const history = await owner.agent.get("/api/v1/currency/rates");
    expect(history.body.data.map((row: { rate: string }) => row.rate)).toEqual(["27500", "27000"]);

    const same = await owner.agent.put("/api/v1/currency").send({ secondCurrency: "USD", rate: 1 });
    expect(same.status).toBe(400);
    expect(same.body.error.code).toBe("SAME_CURRENCY");
    const noRate = await owner.agent.put("/api/v1/currency").send({ secondCurrency: "SOS" });
    expect(noRate.status).toBe(400);

    const cashier = await createLimitedMember(app, owner, "CurCashier", ["sales.create", "sales.read"]);
    const forbidden = await cashier.agent.put("/api/v1/currency").send({ secondCurrency: "SOS", rate: 1 });
    expect(forbidden.status).toBe(403);
    const read = await cashier.agent.get("/api/v1/currency");
    expect(read.body.data.rate).toBe("27500");
  });

  it("takes shillings as cash, books dollars, and prints both on the receipt", async () => {
    const { owner, product, sessionId } = await till("CurSell");
    await shillings(owner, 27500);

    const res = await owner.agent
      .post("/api/v1/pos/checkout")
      .send(sale(sessionId, product.id, [{ method: "CASH", amount: 850000, currency: "SOS", exchangeRate: 27500 }]));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.invoice.status).toBe("PAID");
    const [payment] = res.body.data.payments;
    expect(payment).toMatchObject({
      method: "CASH",
      amount: "30.00",
      tenderCurrency: "SOS",
      tenderAmount: "850000.00",
      exchangeRate: "27500",
    });
    const snapshot = res.body.data.receipt.snapshot;
    expect(snapshot.change).toBe("0.91");
    expect(snapshot.second).toEqual({
      currency: "SOS",
      rate: "27500",
      totalAmount: "825000.00",
      change: "25000.00",
      amountDue: "0.00",
    });
    expect(snapshot.payments[0]).toMatchObject({ tenderCurrency: "SOS", tenderAmount: "850000.00" });

    // Dollars and shillings together: $20 and 275,000 Sh pay $30 exactly.
    const mixed = await owner.agent.post("/api/v1/pos/checkout").send(
      sale(sessionId, product.id, [
        { method: "CASH", amount: 20 },
        { method: "CASH", amount: 275000, currency: "SOS", exchangeRate: 27500 },
      ]),
    );
    expect(mixed.status, JSON.stringify(mixed.body)).toBe(201);
    expect(mixed.body.data.receipt.snapshot.change).toBe("0.00");

    // A sale in dollars still shows the shilling total.
    const dollars = await owner.agent
      .post("/api/v1/pos/checkout")
      .send(sale(sessionId, product.id, [{ method: "CASH", amount: 30 }]));
    expect(dollars.body.data.receipt.snapshot.second.totalAmount).toBe("825000.00");
    const stored = await prisma.payment.findFirstOrThrow({ where: { invoiceId: dollars.body.data.invoice.id } });
    expect(stored.tenderCurrency).toBeNull();
  });

  it("catches a changed rate online, accepts an earlier rate from an offline till, and refuses other currencies", async () => {
    const { owner, product, sessionId } = await till("CurRate");
    await shillings(owner, 27000);
    await shillings(owner, 27500);

    const stale = await owner.agent
      .post("/api/v1/pos/checkout")
      .send(sale(sessionId, product.id, [{ method: "CASH", amount: 810000, currency: "SOS", exchangeRate: 27000 }]));
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("RATE_CHANGED");

    const offline = {
      ...sale(sessionId, product.id, [{ method: "CASH", amount: 810000, currency: "SOS", exchangeRate: 27000 }]),
      clientCreatedAt: new Date().toISOString(),
    };
    const synced = await owner.agent.post("/api/v1/pos/sync").send({ transactions: [offline] });
    expect(synced.body.data[0].status, JSON.stringify(synced.body)).toBe("SYNCED");
    const payment = await prisma.payment.findFirstOrThrow({ where: { sessionId, tenderCurrency: "SOS" } });
    expect(payment.exchangeRate!.toString()).toBe("27000");
    expect(payment.amount.toFixed(2)).toBe("30.00");

    const made = {
      ...sale(sessionId, product.id, [{ method: "CASH", amount: 810000, currency: "SOS", exchangeRate: 26000 }]),
      clientCreatedAt: new Date().toISOString(),
    };
    const unknownRate = await owner.agent.post("/api/v1/pos/sync").send({ transactions: [made] });
    expect(unknownRate.body.data[0].status).toBe("CONFLICT");

    const kes = await owner.agent
      .post("/api/v1/pos/checkout")
      .send(sale(sessionId, product.id, [{ method: "CASH", amount: 4000, currency: "KES", exchangeRate: 130 }]));
    expect(kes.status).toBe(409);
    expect(kes.body.error.code).toBe("CURRENCY_NOT_ACCEPTED");

    const evc = await owner.agent
      .post("/api/v1/pos/checkout")
      .send(sale(sessionId, product.id, [{ method: "EVC_PLUS", amount: 30, currency: "SOS", exchangeRate: 27500 }]));
    expect(evc.status).toBe(400);

    // Switched off: shillings are no longer taken.
    await owner.agent.put("/api/v1/currency").send({ secondCurrency: null });
    const off = await owner.agent
      .post("/api/v1/pos/checkout")
      .send(sale(sessionId, product.id, [{ method: "CASH", amount: 825000, currency: "SOS", exchangeRate: 27500 }]));
    expect(off.status).toBe(409);
    expect(off.body.error.code).toBe("CURRENCY_NOT_ACCEPTED");
  });
});
