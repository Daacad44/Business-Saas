import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";
import { createProduct, setStock } from "./sales-test-helpers.js";

const app = createApp();
const txId = () => `tx-${randomUUID()}`;
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

async function shop(label: string, stock = "50") {
  const owner = await registerAndOnboard(app, label);
  const product = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00", costPrice: "4.00" });
  await setStock({
    businessId: owner.businessId,
    warehouseId: owner.warehouseId,
    productId: product.id,
    quantity: stock,
    userId: owner.userId,
  });
  const terminal = await owner.agent
    .post("/api/v1/pos/terminals")
    .send({ name: "Till 1", code: "T1", branchId: owner.branchId, warehouseId: owner.warehouseId });
  expect(terminal.status).toBe(201);
  const session = await owner.agent
    .post("/api/v1/pos/sessions")
    .send({ terminalId: terminal.body.data.id, openingFloat: 20 });
  expect(session.status).toBe(201);
  return { owner, product, terminalId: terminal.body.data.id as string, sessionId: session.body.data.id as string };
}

describe("POS checkout", () => {
  it("splits payment across cash and EVC Plus, gives change, issues a receipt, and moves stock once", async () => {
    const { owner, product, sessionId } = await shop("PosSplit");
    const clientTransactionId = txId();
    const body = {
      sessionId,
      clientTransactionId,
      items: [{ productId: product.id, quantity: 3, unitPrice: 10 }],
      tenders: [
        { method: "EVC_PLUS", amount: 10, reference: "EVC-123" },
        { method: "CASH", amount: 50 },
      ],
    };
    const res = await owner.agent.post("/api/v1/pos/checkout").send(body);
    expect(res.status).toBe(201);
    expect(res.body.data.channel).toBe("POS");
    expect(res.body.data.totalAmount).toBe("30.00");
    expect(res.body.data.invoice.status).toBe("PAID");
    const payments = res.body.data.payments as Array<{ method: string; amount: string }>;
    expect(payments.map((p) => [p.method, p.amount])).toEqual([
      ["EVC_PLUS", "10.00"],
      ["CASH", "20.00"],
    ]);
    expect(res.body.data.receipt.snapshot.change).toBe("30.00");
    expect(res.body.data.receipt.receiptNumber).toMatch(/^R-/);

    // Same device id again: the first sale comes back, nothing is sold twice.
    const again = await owner.agent.post("/api/v1/pos/checkout").send(body);
    expect(again.status).toBe(200);
    expect(again.body.data.id).toBe(res.body.data.id);
    const level = await prisma.stockLevel.findFirstOrThrow({ where: { productId: product.id } });
    expect(level.quantity.toString()).toBe("47");

    const drawer = await owner.agent.get("/api/v1/pos/sessions/current");
    expect(drawer.body.data.cashInDrawer).toBe("40.00");
    expect(drawer.body.data.salesCount).toBe(1);
  });

  it("refuses a sale whose till price is out of date", async () => {
    const { owner, product, sessionId } = await shop("PosPrice");
    const res = await owner.agent.post("/api/v1/pos/checkout").send({
      sessionId,
      clientTransactionId: txId(),
      items: [{ productId: product.id, quantity: 1, unitPrice: 9 }],
      tenders: [{ method: "CASH", amount: 10 }],
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("PRICE_CHANGED");
  });

  it("refuses card payments above the total and short payments without a customer", async () => {
    const { owner, product, sessionId } = await shop("PosTender");
    const over = await owner.agent.post("/api/v1/pos/checkout").send({
      sessionId,
      clientTransactionId: txId(),
      items: [{ productId: product.id, quantity: 1 }],
      tenders: [{ method: "CARD", amount: 15 }],
    });
    expect(over.status).toBe(409);
    const short = await owner.agent.post("/api/v1/pos/checkout").send({
      sessionId,
      clientTransactionId: txId(),
      items: [{ productId: product.id, quantity: 1 }],
      tenders: [{ method: "CASH", amount: 4 }],
    });
    expect(short.status).toBe(409);
  });

  it("puts the unpaid part on the customer's account as a partly paid debt", async () => {
    const { owner, product, sessionId } = await shop("PosPartial");
    const customer = await owner.agent.post("/api/v1/customers").send({ fullName: "Hodan", creditLimit: 100 });
    const res = await owner.agent.post("/api/v1/pos/checkout").send({
      sessionId,
      clientTransactionId: txId(),
      customerId: customer.body.data.id,
      dueDate: inDays(14),
      items: [{ productId: product.id, quantity: 5 }],
      tenders: [{ method: "ZAAD", amount: 20 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.data.type).toBe("CREDIT");
    expect(res.body.data.invoice.status).toBe("PARTIALLY_PAID");
    expect(res.body.data.invoice.amountDue).toBe("30.00");
    expect(res.body.data.debt.outstandingAmount).toBe("30.00");
    expect(res.body.data.debt.status).toBe("PARTIALLY_PAID");
  });

  it("enforces the discount limit unless the user may override it", async () => {
    const { owner, product, sessionId } = await shop("PosDiscount");
    expect((await owner.agent.put("/api/v1/pos/discount-policy").send({ maxDiscountPercent: 10 })).status).toBe(200);

    const cashier = await createLimitedMember(app, owner, "PosDiscountCashier", ["sales.create", "sales.read"]);
    const terminal = await owner.agent
      .post("/api/v1/pos/terminals")
      .send({ name: "Till 2", code: "T2", branchId: owner.branchId, warehouseId: owner.warehouseId });
    const mine = await cashier.agent
      .post("/api/v1/pos/sessions")
      .send({ terminalId: terminal.body.data.id, openingFloat: 0 });
    expect(mine.status).toBe(201);

    const tooMuch = await cashier.agent.post("/api/v1/pos/checkout").send({
      sessionId: mine.body.data.id,
      clientTransactionId: txId(),
      items: [{ productId: product.id, quantity: 2, discountPercent: 20 }],
      tenders: [{ method: "CASH", amount: 20 }],
    });
    expect(tooMuch.status).toBe(403);
    expect(tooMuch.body.error.code).toBe("DISCOUNT_LIMIT_EXCEEDED");

    // The owner holds pos.discount_override.
    const ok = await owner.agent.post("/api/v1/pos/checkout").send({
      sessionId,
      clientTransactionId: txId(),
      items: [{ productId: product.id, quantity: 2, discountPercent: 20 }],
      tenders: [{ method: "CASH", amount: 16 }],
    });
    expect(ok.status).toBe(201);
    expect(ok.body.data.totalAmount).toBe("16.00");

    // A cashier cannot sell into someone else's drawer.
    const foreign = await cashier.agent.post("/api/v1/pos/checkout").send({
      sessionId,
      clientTransactionId: txId(),
      items: [{ productId: product.id, quantity: 1 }],
      tenders: [{ method: "CASH", amount: 10 }],
    });
    expect(foreign.status).toBe(403);
  });
});

describe("Cash drawer sessions", () => {
  it("allows one open drawer per till and per cashier, and works out the variance at closing", async () => {
    const { owner, product, terminalId, sessionId } = await shop("PosDrawer");
    const second = await owner.agent.post("/api/v1/pos/sessions").send({ terminalId, openingFloat: 0 });
    expect(second.status).toBe(409);

    await owner.agent.post("/api/v1/pos/checkout").send({
      sessionId,
      clientTransactionId: txId(),
      items: [{ productId: product.id, quantity: 2 }],
      tenders: [{ method: "CASH", amount: 20 }],
    });
    const sale = await prisma.sale.findFirstOrThrow({ where: { sessionId } });
    const saleItem = await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.id } });

    // A refund at the till comes out of the drawer.
    const ret = await owner.agent
      .post(`/api/v1/sales/${sale.id}/return`)
      .send({ sessionId, items: [{ saleItemId: saleItem.id, quantity: 1 }] });
    expect(ret.status).toBe(201);
    expect(ret.body.data.refund.amount).toBe("10.00");
    expect(ret.body.data.refund.kind).toBe("REFUND");

    const closed = await owner.agent.post(`/api/v1/pos/sessions/${sessionId}/close`).send({ countedCash: 28 });
    expect(closed.status).toBe(200);
    expect(closed.body.data.expectedCash).toBe("30.00");
    expect(closed.body.data.cashVariance).toBe("-2.00");

    const after = await owner.agent.post("/api/v1/pos/checkout").send({
      sessionId,
      clientTransactionId: txId(),
      items: [{ productId: product.id, quantity: 1 }],
      tenders: [{ method: "CASH", amount: 10 }],
    });
    expect(after.status).toBe(409);
    expect(after.body.error.code).toBe("SESSION_CLOSED");
  });
});

describe("Offline sync", () => {
  it("records offline sales once, and holds price and stock conflicts for a manager", async () => {
    const { owner, product, sessionId } = await shop("PosSync", "3");
    const good = {
      sessionId,
      clientTransactionId: txId(),
      clientCreatedAt: new Date(Date.now() - 60_000).toISOString(),
      items: [{ productId: product.id, quantity: 1, unitPrice: 10 }],
      tenders: [{ method: "CASH", amount: 10 }],
    };
    const oldPrice = {
      ...good,
      clientTransactionId: txId(),
      items: [{ productId: product.id, quantity: 1, unitPrice: 8 }],
      tenders: [{ method: "CASH", amount: 8 }],
    };
    const noStock = {
      ...good,
      clientTransactionId: txId(),
      items: [{ productId: product.id, quantity: 5, unitPrice: 10 }],
      tenders: [{ method: "CASH", amount: 50 }],
    };

    const res = await owner.agent.post("/api/v1/pos/sync").send({ transactions: [good, oldPrice, noStock] });
    expect(res.status).toBe(200);
    const results = res.body.data as Array<{ status: string; conflictType: string | null; saleId: string | null }>;
    expect(results.map((r) => [r.status, r.conflictType])).toEqual([
      ["SYNCED", null],
      ["CONFLICT", "PRICE_CHANGED"],
      ["CONFLICT", "INSUFFICIENT_STOCK"],
    ]);
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: results[0]!.saleId! } });
    expect(sale.soldAt.toISOString()).toBe(good.clientCreatedAt);

    // Sending the queue again changes nothing.
    const again = await owner.agent.post("/api/v1/pos/sync").send({ transactions: [good, oldPrice] });
    expect(again.body.data[0].saleId).toBe(results[0]!.saleId);
    expect(again.body.data[1].status).toBe("CONFLICT");
    expect(await prisma.sale.count({ where: { sessionId } })).toBe(1);

    const conflicts = await owner.agent.get("/api/v1/pos/transactions?status=CONFLICT");
    expect(conflicts.body.data).toHaveLength(2);
    const priceRow = conflicts.body.data.find((row: { conflictType: string }) => row.conflictType === "PRICE_CHANGED");
    const stockRow = conflicts.body.data.find(
      (row: { conflictType: string }) => row.conflictType === "INSUFFICIENT_STOCK",
    );

    // A stock conflict cannot just be accepted.
    const bad = await owner.agent.post(`/api/v1/pos/transactions/${stockRow.id}/resolve`).send({ action: "ACCEPT" });
    expect(bad.status).toBe(409);

    // The manager accepts the price the customer paid.
    const accepted = await owner.agent
      .post(`/api/v1/pos/transactions/${priceRow.id}/resolve`)
      .send({ action: "ACCEPT", note: "Old shelf label" });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.status).toBe("SYNCED");
    const acceptedSale = await prisma.sale.findUniqueOrThrow({ where: { id: accepted.body.data.saleId } });
    expect(acceptedSale.totalAmount.toFixed(2)).toBe("8.00");

    const rejected = await owner.agent
      .post(`/api/v1/pos/transactions/${stockRow.id}/resolve`)
      .send({ action: "REJECT" });
    expect(rejected.body.data.status).toBe("REJECTED");
    const level = await prisma.stockLevel.findFirstOrThrow({ where: { productId: product.id } });
    expect(level.quantity.toString()).toBe("1");
  });

  it("holds an offline sale that arrives after its drawer was closed", async () => {
    const { owner, product, sessionId } = await shop("PosLate");
    await owner.agent.post(`/api/v1/pos/sessions/${sessionId}/close`).send({ countedCash: 30 });
    const late = {
      sessionId,
      clientTransactionId: txId(),
      clientCreatedAt: new Date(Date.now() - 600_000).toISOString(),
      items: [{ productId: product.id, quantity: 1, unitPrice: 10 }],
      tenders: [{ method: "CASH", amount: 10 }],
    };
    const res = await owner.agent.post("/api/v1/pos/sync").send({ transactions: [late] });
    expect(res.body.data[0].conflictType).toBe("SESSION_CLOSED");
    const row = await prisma.posTransaction.findFirstOrThrow({
      where: { clientTransactionId: late.clientTransactionId },
    });
    const accepted = await owner.agent.post(`/api/v1/pos/transactions/${row.id}/resolve`).send({ action: "ACCEPT" });
    expect(accepted.status).toBe(200);
    // The closed drawer now expects the late cash: 20 float + 10 = 30, counted 30.
    const session = await prisma.cashierSession.findUniqueOrThrow({ where: { id: sessionId } });
    expect(session.expectedCash?.toFixed(2)).toBe("30.00");
    expect(session.cashVariance?.toFixed(2)).toBe("0.00");
  });

  it("keeps tenants apart", async () => {
    const a = await shop("PosTenantA");
    const b = await shop("PosTenantB");
    const res = await b.owner.agent.post("/api/v1/pos/checkout").send({
      sessionId: a.sessionId,
      clientTransactionId: txId(),
      items: [{ productId: b.product.id, quantity: 1 }],
      tenders: [{ method: "CASH", amount: 10 }],
    });
    expect(res.status).toBe(404);
    const sync = await b.owner.agent.post("/api/v1/pos/sync").send({
      transactions: [
        {
          sessionId: a.sessionId,
          clientTransactionId: txId(),
          clientCreatedAt: new Date().toISOString(),
          items: [{ productId: a.product.id, quantity: 1 }],
          tenders: [{ method: "CASH", amount: 10 }],
        },
      ],
    });
    expect(sync.body.data[0].status).toBe("REJECTED");
    expect((await b.owner.agent.get(`/api/v1/pos/sessions/${a.sessionId}`)).status).toBe(404);
  });
});

describe("Sales orders", () => {
  it("quotes, confirms with reserved stock, and fulfils at the quoted price", async () => {
    const owner = await registerAndOnboard(app, "OrderFlow");
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "25.00" });
    await setStock({
      businessId: owner.businessId,
      warehouseId: owner.warehouseId,
      productId: product.id,
      quantity: "10",
      userId: owner.userId,
    });
    const customer = await owner.agent.post("/api/v1/customers").send({ fullName: "Order Buyer", creditLimit: 500 });

    const quote = await owner.agent.post("/api/v1/sales-orders").send({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      customerId: customer.body.data.id,
      items: [{ productId: product.id, quantity: 4 }],
      discountAmount: 10,
      validUntil: inDays(7),
    });
    expect(quote.status).toBe(201);
    expect(quote.body.data.status).toBe("QUOTATION");
    expect(quote.body.data.totalAmount).toBe("90.00");
    const id = quote.body.data.id as string;

    const confirmed = await owner.agent.post(`/api/v1/sales-orders/${id}/confirm`).send({});
    expect(confirmed.status).toBe(200);
    let level = await prisma.stockLevel.findFirstOrThrow({ where: { productId: product.id } });
    expect(level.reservedQuantity.toString()).toBe("4");

    // The price goes up; the order keeps the quoted price.
    await prisma.product.update({ where: { id: product.id }, data: { sellingPrice: "30.00" } });

    const fulfilled = await owner.agent.post(`/api/v1/sales-orders/${id}/fulfil`).send({
      tenders: [{ method: "BANK_TRANSFER", amount: 40, reference: "TRX-1" }],
      dueDate: inDays(30),
    });
    expect(fulfilled.status).toBe(201);
    expect(fulfilled.body.data.status).toBe("FULFILLED");
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: fulfilled.body.data.saleId } });
    expect(sale.channel).toBe("SALES_ORDER");
    expect(sale.totalAmount.toFixed(2)).toBe("90.00");
    const debt = await prisma.customerDebt.findFirstOrThrow({ where: { invoice: { saleId: sale.id } } });
    expect(debt.outstandingAmount.toFixed(2)).toBe("50.00");
    level = await prisma.stockLevel.findFirstOrThrow({ where: { productId: product.id } });
    expect(level.quantity.toString()).toBe("6");
    expect(level.reservedQuantity.toString()).toBe("0");

    const twice = await owner.agent.post(`/api/v1/sales-orders/${id}/fulfil`).send({});
    expect(twice.status).toBe(409);
  });

  it("releases reserved stock when a confirmed order is cancelled", async () => {
    const owner = await registerAndOnboard(app, "OrderCancel");
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "5.00" });
    await setStock({
      businessId: owner.businessId,
      warehouseId: owner.warehouseId,
      productId: product.id,
      quantity: "3",
      userId: owner.userId,
    });
    const order = await owner.agent.post("/api/v1/sales-orders").send({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      items: [{ productId: product.id, quantity: 3 }],
    });
    await owner.agent.post(`/api/v1/sales-orders/${order.body.data.id}/confirm`).send({});

    // Reserved stock cannot be sold to someone else.
    const other = await owner.agent.post("/api/v1/sales").send({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      type: "CASH",
      items: [{ productId: product.id, quantity: 1, unitPrice: 5 }],
    });
    expect(other.status).toBe(409);
    expect(other.body.error.code).toBe("INSUFFICIENT_STOCK");

    const cancelled = await owner.agent
      .post(`/api/v1/sales-orders/${order.body.data.id}/cancel`)
      .send({ reason: "Customer changed their mind" });
    expect(cancelled.body.data.status).toBe("CANCELLED");
    const level = await prisma.stockLevel.findFirstOrThrow({ where: { productId: product.id } });
    expect(level.reservedQuantity.toString()).toBe("0");

    const again = await owner.agent.post(`/api/v1/sales-orders/${order.body.data.id}/confirm`).send({});
    expect(again.status).toBe(409);
  });

  it("refuses to confirm an expired quotation", async () => {
    const owner = await registerAndOnboard(app, "OrderExpired");
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "5.00" });
    const order = await owner.agent.post("/api/v1/sales-orders").send({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      items: [{ productId: product.id, quantity: 1 }],
      validUntil: inDays(-1),
    });
    const res = await owner.agent.post(`/api/v1/sales-orders/${order.body.data.id}/confirm`).send({});
    expect(res.status).toBe(409);
  });
});
