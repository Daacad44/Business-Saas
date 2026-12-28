import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { registerAndOnboard } from "./customers-test-helpers.js";
import { createProduct, setStock } from "./sales-test-helpers.js";

const app = createApp();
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

async function connectSandbox(owner: Owner) {
  const account = await owner.agent.post("/api/v1/integrations/accounts").send({ provider: "SANDBOX_PAYMENTS" });
  expect(account.status, JSON.stringify(account.body)).toBe(201);
}

/** The prompt is sent in the background; the till polls until there is an answer. */
async function waitForAnswer(owner: Owner, id: string) {
  for (let i = 0; i < 50; i += 1) {
    const res = await owner.agent.get(`/api/v1/pos/mobile-charges/${id}`);
    expect(res.status).toBe(200);
    if (!["PENDING", "PROCESSING"].includes(res.body.data.status)) return res.body.data;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("No answer from the sandbox");
}

function charge(owner: Owner, sessionId: string, payerPhone: string, amount = 30) {
  return owner.agent.post("/api/v1/pos/mobile-charges").send({ sessionId, amount, method: "EVC_PLUS", payerPhone });
}

function sell(owner: Owner, sessionId: string, productId: string, tender: Record<string, unknown>) {
  return owner.agent.post("/api/v1/pos/checkout").send({
    sessionId,
    clientTransactionId: txId(),
    items: [{ productId, quantity: 3, unitPrice: 10 }],
    tenders: [tender],
  });
}

describe("Mobile money at the till", () => {
  it("needs a connected provider, then charges the customer's phone and pays exactly one sale", async () => {
    const { owner, product, sessionId } = await till("PosMobile");

    const before = await owner.agent.get("/api/v1/pos/mobile-money");
    expect(before.body.data).toEqual({ available: false, provider: null });
    const refused = await charge(owner, sessionId, "252615000000");
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("MOBILE_MONEY_NOT_CONNECTED");

    await connectSandbox(owner);
    const after = await owner.agent.get("/api/v1/pos/mobile-money");
    expect(after.body.data).toEqual({ available: true, provider: "SANDBOX_PAYMENTS" });

    const created = await charge(owner, sessionId, "252615000000");
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data.purpose).toBe("POS_SALE");
    expect(created.body.data.debtId).toBeNull();
    const paid = await waitForAnswer(owner, created.body.data.id);
    expect(paid.status).toBe("SUCCEEDED");
    expect(paid.providerTransactionId).toBe(`SBX-${paid.reference}`);
    expect(paid.saleId).toBeNull();

    // Not paid yet into any sale: the checkout must name the same method and amount.
    const wrongAmount = await sell(owner, sessionId, product.id, {
      method: "EVC_PLUS",
      amount: 20,
      paymentRequestId: paid.id,
    });
    expect(wrongAmount.status).toBe(409);
    expect(wrongAmount.body.error.code).toBe("MOBILE_CHARGE_MISMATCH");

    const sale = await sell(owner, sessionId, product.id, {
      method: "EVC_PLUS",
      amount: 30,
      paymentRequestId: paid.id,
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect(sale.body.data.invoice.status).toBe("PAID");
    expect(sale.body.data.payments[0].reference).toBe(paid.providerTransactionId);
    const linked = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: paid.id } });
    expect(linked.saleId).toBe(sale.body.data.id);
    // Nothing was booked against a debt: the sale holds the payment.
    expect(linked.paymentId).toBeNull();

    const twice = await sell(owner, sessionId, product.id, {
      method: "EVC_PLUS",
      amount: 30,
      paymentRequestId: paid.id,
    });
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe("MOBILE_CHARGE_USED");

    const list = await owner.agent.get("/api/v1/payment-requests");
    const row = list.body.data.find((item: { id: string }) => item.id === paid.id);
    expect(row.purpose).toBe("POS_SALE");
    expect(row.saleNumber).toBe(sale.body.data.saleNumber);
  });

  it("refuses a declined payment, asks one customer at a time, and lets the cashier cancel a waiting one", async () => {
    const { owner, product, sessionId } = await till("PosMobileNo");
    await connectSandbox(owner);

    // Sandbox: a number ending in 1 declines.
    const declined = await charge(owner, sessionId, "252615000001");
    const answer = await waitForAnswer(owner, declined.body.data.id);
    expect(answer.status).toBe("FAILED");
    const notPaid = await sell(owner, sessionId, product.id, {
      method: "EVC_PLUS",
      amount: 30,
      paymentRequestId: answer.id,
    });
    expect(notPaid.status).toBe(409);
    expect(notPaid.body.error.code).toBe("MOBILE_CHARGE_NOT_PAID");

    // Ending in 2: the provider is busy, so it waits to be sent again.
    const busy = await charge(owner, sessionId, "252615000002");
    const waiting = await waitForAnswer(owner, busy.body.data.id).catch(() => null);
    expect(waiting).toBeNull();
    const second = await charge(owner, sessionId, "252615000000");
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("MOBILE_CHARGE_IN_PROGRESS");

    const cancelled = await owner.agent.post(`/api/v1/pos/mobile-charges/${busy.body.data.id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe("CANCELLED");
    const next = await charge(owner, sessionId, "252615000000");
    expect(next.status).toBe(201);
  });

  it("pays one sale partly by a phone prompt and partly in shillings", async () => {
    const { owner, product, sessionId } = await till("PosMobileSos");
    await connectSandbox(owner);
    const rate = await owner.agent
      .put("/api/v1/currency")
      .send({ secondCurrency: "SOS", rate: 27500, roundingStep: 1000 });
    expect(rate.status).toBe(200);

    const created = await charge(owner, sessionId, "252615000000", 20);
    const paid = await waitForAnswer(owner, created.body.data.id);
    expect(paid.status).toBe("SUCCEEDED");

    const res = await owner.agent.post("/api/v1/pos/checkout").send({
      sessionId,
      clientTransactionId: txId(),
      items: [{ productId: product.id, quantity: 3, unitPrice: 10 }],
      tenders: [
        { method: "EVC_PLUS", amount: 20, paymentRequestId: paid.id },
        { method: "CASH", amount: 275000, currency: "SOS", exchangeRate: 27500 },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.invoice.status).toBe("PAID");
    const byMethod = Object.fromEntries(
      res.body.data.payments.map((payment: { method: string }) => [payment.method, payment]),
    );
    expect(byMethod.EVC_PLUS).toMatchObject({ amount: "20.00", reference: paid.providerTransactionId });
    expect(byMethod.CASH).toMatchObject({ amount: "10.00", tenderCurrency: "SOS", tenderAmount: "275000.00" });
  });

  it("keeps a till payment to its own business and till", async () => {
    const first = await till("PosMobileA");
    const other = await till("PosMobileB");
    await connectSandbox(first.owner);
    const created = await charge(first.owner, first.sessionId, "252615000000");
    const paid = await waitForAnswer(first.owner, created.body.data.id);

    const elsewhere = await sell(other.owner, other.sessionId, other.product.id, {
      method: "EVC_PLUS",
      amount: 30,
      paymentRequestId: paid.id,
    });
    expect(elsewhere.status).toBe(409);
    expect(elsewhere.body.error.code).toBe("MOBILE_CHARGE_MISMATCH");
    const peek = await other.owner.agent.get(`/api/v1/pos/mobile-charges/${paid.id}`);
    expect(peek.status).toBe(404);

    // The database refuses a debt request without its debt.
    await expect(
      prisma.$executeRaw`UPDATE "payment_requests" SET "purpose" = 'DEBT' WHERE "id" = ${paid.id}::uuid`,
    ).rejects.toThrow();
  });
});
