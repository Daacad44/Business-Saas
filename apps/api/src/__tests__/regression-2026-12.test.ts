/**
 * Regression suite for defects found in the December 2026 full-system review.
 * Every test here failed against the code as it stood before that review.
 */
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { addMemberWithRole } from "../modules/reports/__test-support__/fixtures.js";
import { registerAndOnboard } from "./customers-test-helpers.js";
import { createProduct, setStock } from "./sales-test-helpers.js";

const app = createApp();
type Owner = Awaited<ReturnType<typeof registerAndOnboard>>;

async function stocked(owner: Owner, opts: { price?: string; cost?: string; tax?: string; qty?: string } = {}) {
  const product = await createProduct({
    businessId: owner.businessId,
    sellingPrice: opts.price ?? "10.00",
    costPrice: opts.cost ?? "4.00",
    taxRate: opts.tax ?? "0",
  });
  await setStock({
    businessId: owner.businessId,
    warehouseId: owner.warehouseId,
    productId: product.id,
    quantity: opts.qty ?? "100",
    userId: owner.userId,
  });
  return product;
}

function saleBody(owner: Owner, items: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  return {
    branchId: owner.branchId,
    warehouseId: owner.warehouseId,
    type: "CASH",
    items: items.map((item) => ({ unitPrice: 1, ...item })),
    ...extra,
  };
}

async function creditSale(owner: Owner, customerId: string, productId: string, quantity: number) {
  const res = await owner.agent.post("/api/v1/sales").send(
    saleBody(owner, [{ productId, quantity }], {
      type: "CREDIT",
      customerId,
      dueDate: new Date(Date.now() + 5 * 86400000).toISOString(),
    }),
  );
  expect(res.status).toBe(201);
  return res.body.data;
}

async function makeCustomer(owner: Owner, extra: Record<string, unknown> = {}) {
  const res = await owner.agent
    .post("/api/v1/customers")
    .send({ fullName: "Reg Customer", creditLimit: 100000, ...extra });
  expect(res.status).toBe(201);
  return res.body.data.id as string;
}

async function level(owner: Owner, productId: string, warehouseId = owner.warehouseId) {
  const row = await prisma.stockLevel.findFirst({ where: { businessId: owner.businessId, warehouseId, productId } });
  return row?.quantity.toString() ?? null;
}

describe("staff roles can actually do their job", () => {
  it("lets a cashier load everything the POS needs and complete a sale", async () => {
    const owner = await registerAndOnboard(app, "RegCashier");
    const product = await stocked(owner);
    const cashier = await addMemberWithRole(app, owner.businessId, "cashier", "RegCashierMember");

    expect((await cashier.agent.get("/api/v1/branches")).status).toBe(200);
    expect((await cashier.agent.get("/api/v1/warehouses")).status).toBe(200);
    const products = await cashier.agent.get("/api/v1/products");
    expect(products.status).toBe(200);
    expect(products.body.data[0].sellingPrice).toBe("10.00");
    expect(products.body.data[0].costPrice).toBeNull();
    expect((await cashier.agent.get(`/api/v1/products/${product.id}/variants`)).status).toBe(200);

    const sale = await cashier.agent
      .post("/api/v1/sales")
      .send(saleBody(owner, [{ productId: product.id, quantity: 1 }]));
    expect(sale.status).toBe(201);

    // Still cannot administer locations or edit the catalogue.
    expect((await cashier.agent.post("/api/v1/branches").send({ name: "Nope", code: "NO" })).status).toBe(403);
    expect((await cashier.agent.patch(`/api/v1/products/${product.id}`).send({ sellingPrice: 1 })).status).toBe(403);
    expect((await cashier.agent.get("/api/v1/inventory/stock-levels")).status).toBe(403);
  });

  it("stops an owner from demoting or disabling themselves and orphaning the business", async () => {
    const owner = await registerAndOnboard(app, "RegOwnerSelf");
    const membership = await prisma.membership.findFirstOrThrow({ where: { businessId: owner.businessId } });
    const res = await owner.agent.patch(`/api/v1/users/${membership.id}`).send({ status: "DISABLED" });
    expect(res.status).toBe(403);
  });

  it("allows re-inviting an email whose previous invitation expired", async () => {
    const owner = await registerAndOnboard(app, "RegReinvite");
    const role = await prisma.role.findFirstOrThrow({ where: { businessId: owner.businessId, slug: "cashier" } });
    const email = `reinvite.${Date.now()}@daljir.test`;
    expect((await owner.agent.post("/api/v1/users/invite").send({ email, roleId: role.id })).status).toBe(201);
    expect((await owner.agent.post("/api/v1/users/invite").send({ email, roleId: role.id })).status).toBe(409);
    await prisma.invitation.updateMany({ where: { email }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await owner.agent.post("/api/v1/users/invite").send({ email, roleId: role.id })).status).toBe(201);
  });
});

describe("sales", () => {
  it("sells a product that does not track stock, and accepts its return, without touching the ledger", async () => {
    const owner = await registerAndOnboard(app, "RegUntracked");
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "15.00" });
    await prisma.product.update({ where: { id: product.id }, data: { trackStock: false } });
    const sale = await owner.agent
      .post("/api/v1/sales")
      .send(saleBody(owner, [{ productId: product.id, quantity: 2 }]));
    expect(sale.status).toBe(201);
    expect(await level(owner, product.id)).toBeNull();
    const ret = await owner.agent
      .post(`/api/v1/sales/${sale.body.data.id}/return`)
      .send({ items: [{ saleItemId: sale.body.data.items[0].id, quantity: 1 }] });
    expect(ret.status).toBe(201);
    expect(await level(owner, product.id)).toBeNull();
  });

  it("refuses to sell an archived product", async () => {
    const owner = await registerAndOnboard(app, "RegArchived");
    const product = await stocked(owner);
    await prisma.product.update({ where: { id: product.id }, data: { status: "ARCHIVED" } });
    const sale = await owner.agent
      .post("/api/v1/sales")
      .send(saleBody(owner, [{ productId: product.id, quantity: 1 }]));
    expect(sale.status).toBe(409);
  });

  it("keeps line totals and the sale total equal to the cent", async () => {
    const owner = await registerAndOnboard(app, "RegRounding");
    const product = await stocked(owner, { price: "0.35", tax: "5" });
    const other = await stocked(owner, { price: "0.35", tax: "5" });
    const third = await stocked(owner, { price: "0.35", tax: "5" });
    const sale = await owner.agent.post("/api/v1/sales").send(
      saleBody(
        owner,
        [product, other, third].map((p) => ({ productId: p.id, quantity: 1 })),
      ),
    );
    const lineSum = (sale.body.data.items as Array<{ totalAmount: string }>).reduce(
      (sum, item) => sum + Math.round(Number(item.totalAmount) * 100),
      0,
    );
    expect(Math.round(Number(sale.body.data.totalAmount) * 100)).toBe(lineSum);
  });

  it("does not deadlock when concurrent operations touch the same products in opposite order", async () => {
    const owner = await registerAndOnboard(app, "RegDeadlock");
    const a = await stocked(owner);
    const b = await stocked(owner);
    const adjust = (ids: string[]) =>
      owner.agent.post("/api/v1/inventory/adjustments").send({
        warehouseId: owner.warehouseId,
        reason: "RECOUNT",
        items: ids.map((productId) => ({ productId, quantityDelta: 1 })),
      });
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => adjust(i % 2 ? [a.id, b.id] : [b.id, a.id])),
    );
    expect(results.map((r) => r.status)).toEqual(Array(12).fill(201));
    expect(await level(owner, a.id)).toBe("112");
  });
});

describe("sales returns refund what was actually paid", () => {
  it("honours line discount, order discount and tax", async () => {
    const owner = await registerAndOnboard(app, "RegRefund");
    const product = await stocked(owner, { price: "100.00", tax: "10" });
    // 2 x 100 = 200, line discount 20, tax 18 => 198, order discount 18 => 180.00 paid
    const sale = await owner.agent
      .post("/api/v1/sales")
      .send(saleBody(owner, [{ productId: product.id, quantity: 2, discountAmount: 20 }], { discountAmount: 18 }));
    expect(sale.body.data.totalAmount).toBe("180.00");
    const saleItemId = sale.body.data.items[0].id;
    const url = `/api/v1/sales/${sale.body.data.id}/return`;
    const first = await owner.agent.post(url).send({ items: [{ saleItemId, quantity: 1 }] });
    expect(first.body.data.totalAmount).toBe("90.00");
    const second = await owner.agent.post(url).send({ items: [{ saleItemId, quantity: 1 }] });
    expect(second.body.data.totalAmount).toBe("90.00");
    expect(second.body.data.invoice.totalAmount).toBe("0.00");
  });

  it("rejects the same line listed twice to exceed the sold quantity", async () => {
    const owner = await registerAndOnboard(app, "RegDupReturn");
    const product = await stocked(owner, { qty: "10" });
    const sale = await owner.agent
      .post("/api/v1/sales")
      .send(saleBody(owner, [{ productId: product.id, quantity: 2 }]));
    const saleItemId = sale.body.data.items[0].id;
    const res = await owner.agent.post(`/api/v1/sales/${sale.body.data.id}/return`).send({
      items: [
        { saleItemId, quantity: 2 },
        { saleItemId, quantity: 2 },
      ],
    });
    expect(res.status).toBe(409);
    expect(await level(owner, product.id)).toBe("8");
  });

  it("accepts only one of several simultaneous full returns", async () => {
    const owner = await registerAndOnboard(app, "RegConcReturn");
    const product = await stocked(owner, { qty: "10" });
    const sale = await owner.agent
      .post("/api/v1/sales")
      .send(saleBody(owner, [{ productId: product.id, quantity: 5 }]));
    const saleItemId = sale.body.data.items[0].id;
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        owner.agent.post(`/api/v1/sales/${sale.body.data.id}/return`).send({ items: [{ saleItemId, quantity: 5 }] }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await level(owner, product.id)).toBe("10");
  });
});

describe("payments under concurrency", () => {
  it("never accepts more than the amount due when the same payment is submitted at once", async () => {
    const owner = await registerAndOnboard(app, "RegConcPay");
    const product = await stocked(owner);
    const customerId = await makeCustomer(owner);
    const sale = await creditSale(owner, customerId, product.id, 10);
    const results = await Promise.all([
      ...Array.from({ length: 4 }, () =>
        owner.agent.post(`/api/v1/sales/${sale.id}/payment`).send({ amount: 100, method: "CASH" }),
      ),
      ...Array.from({ length: 4 }, () =>
        owner.agent.post(`/api/v1/debts/${sale.debt.id}/payments`).send({ amount: 100, method: "CASH" }),
      ),
    ]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const paid = await prisma.payment.aggregate({ where: { invoiceId: sale.invoice.id }, _sum: { amount: true } });
    expect(paid._sum.amount?.toString()).toBe("100");
  });

  it("keeps the customer balance right when different debts are paid at once", async () => {
    const owner = await registerAndOnboard(app, "RegConcBalance");
    const product = await stocked(owner);
    const customerId = await makeCustomer(owner);
    const sales = [];
    for (let i = 0; i < 6; i += 1) sales.push(await creditSale(owner, customerId, product.id, 1));
    const results = await Promise.all(
      sales.map((sale) =>
        owner.agent.post(`/api/v1/debts/${sale.debt.id}/payments`).send({ amount: 10, method: "CASH" }),
      ),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect(customer.currentBalance.toString()).toBe("0");
  });

  it("never overpays a supplier when the same payment is submitted at once", async () => {
    const owner = await registerAndOnboard(app, "RegConcSupplier");
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00" });
    const supplier = await owner.agent.post("/api/v1/suppliers").send({ name: "Reg Supplier" });
    const supplierId = supplier.body.data.id;
    const purchase = await owner.agent.post("/api/v1/purchases").send({
      supplierId,
      warehouseId: owner.warehouseId,
      items: [{ productId: product.id, quantity: 10, unitCost: 5 }],
    });
    expect(purchase.status).toBe(201);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        owner.agent.post(`/api/v1/suppliers/${supplierId}/payments`).send({ amount: 50, method: "CASH" }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  });
});

describe("inventory integrity", () => {
  it("receives a transfer exactly once when Receive is clicked several times", async () => {
    const owner = await registerAndOnboard(app, "RegConcTransfer");
    const product = await stocked(owner, { qty: "10" });
    const target = await owner.agent
      .post("/api/v1/warehouses")
      .send({ branchId: owner.branchId, name: "Second", code: "SECOND" });
    const transfer = await owner.agent.post("/api/v1/inventory/transfers").send({
      fromWarehouseId: owner.warehouseId,
      toWarehouseId: target.body.data.id,
      items: [{ productId: product.id, quantity: 4 }],
    });
    expect(transfer.status).toBe(201);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        owner.agent.post(`/api/v1/inventory/transfers/${transfer.body.data.id}/receive`).send({}),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await level(owner, product.id, target.body.data.id)).toBe("4");
  });

  it("rejects an adjustment that pairs a product with another product's variant", async () => {
    const owner = await registerAndOnboard(app, "RegVariantPair");
    const a = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00" });
    const b = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00" });
    const variant = await owner.agent
      .post(`/api/v1/products/${b.id}/variants`)
      .send({ name: "Red", sku: `RED-${Date.now()}`, sellingPrice: 10 });
    const res = await owner.agent.post("/api/v1/inventory/adjustments").send({
      warehouseId: owner.warehouseId,
      reason: "RECOUNT",
      items: [{ productId: a.id, variantId: variant.body.data.id, quantityDelta: 5 }],
    });
    expect(res.status).toBe(404);
  });
});

describe("reports", () => {
  it("reports profit net of tax, order discounts and returns, and agrees with the dashboard", async () => {
    const owner = await registerAndOnboard(app, "RegProfit");
    const product = await stocked(owner, { price: "100.00", cost: "60.00", tax: "10" });
    // 4 x 100 = 400 + 40 tax - 40 order discount = 400 paid. Ex-tax 360, cost 240.
    const sale = await owner.agent
      .post("/api/v1/sales")
      .send(saleBody(owner, [{ productId: product.id, quantity: 4 }], { discountAmount: 40 }));
    const profit = await owner.agent.get("/api/v1/reports/profit");
    expect(profit.body.data.totals).toMatchObject({ revenue: "360.00", cost: "240.00", grossProfit: "120.00" });

    await owner.agent
      .post(`/api/v1/sales/${sale.body.data.id}/return`)
      .send({ items: [{ saleItemId: sale.body.data.items[0].id, quantity: 2 }] });
    const after = await owner.agent.get("/api/v1/reports/profit");
    expect(after.body.data.totals).toMatchObject({ revenue: "180.00", cost: "120.00", grossProfit: "60.00" });
    const byProduct = await owner.agent.get("/api/v1/reports/profit/by-product");
    expect(byProduct.body.data[0]).toMatchObject({ quantitySold: "2.000", grossProfit: "60.00" });
    const dashboard = await owner.agent.get("/api/v1/reports/dashboard");
    expect(dashboard.body.data.today).toMatchObject({ revenue: "200.00", grossProfit: "60.00" });
    const sales = await owner.agent.get("/api/v1/reports/sales");
    expect(sales.body.data.totals).toMatchObject({ revenue: "400.00", returns: "200.00", netRevenue: "200.00" });
  });

  it("uses the business calendar day, not the UTC day", async () => {
    const owner = await registerAndOnboard(app, "RegTimezone");
    const product = await stocked(owner);
    const sale = await owner.agent
      .post("/api/v1/sales")
      .send(saleBody(owner, [{ productId: product.id, quantity: 1 }]));
    // 00:30 on 10 March in Mogadishu (UTC+3) is still 9 March in UTC.
    await prisma.sale.update({
      where: { id: sale.body.data.id },
      data: { soldAt: new Date("2026-03-09T21:30:00.000Z") },
    });
    const dashboard = await owner.agent.get("/api/v1/reports/dashboard").query({ asOf: "2026-03-10T09:00:00.000Z" });
    expect(dashboard.body.data.today.revenue).toBe("10.00");
    const report = await owner.agent
      .get("/api/v1/reports/sales")
      .query({ startDate: "2026-03-01T00:00:00.000Z", endDate: "2026-03-31T00:00:00.000Z" });
    // Bucket start = local midnight of 10 March.
    expect(report.body.data.breakdown[0].period).toBe("2026-03-09T21:00:00.000Z");
  });
});

describe("debt reminders", () => {
  it("refuses to record an SMS as sent when the customer has no phone number", async () => {
    const owner = await registerAndOnboard(app, "RegRemindNoPhone");
    const product = await stocked(owner);
    const sale = await creditSale(owner, await makeCustomer(owner), product.id, 1);
    const res = await owner.agent.post(`/api/v1/debts/${sale.debt.id}/remind`).send({ channel: "SMS" });
    expect(res.status).toBe(409);
    const debt = await prisma.customerDebt.findUniqueOrThrow({ where: { id: sale.debt.id } });
    expect(debt.remindersSent).toBe(0);
  });

  it("sends through the real channel pipeline and leaves a message row", async () => {
    const owner = await registerAndOnboard(app, "RegRemindSms");
    const product = await stocked(owner);
    const customerId = await makeCustomer(owner, { phone: "+252610000001" });
    const sale = await creditSale(owner, customerId, product.id, 1);
    const res = await owner.agent.post(`/api/v1/debts/${sale.debt.id}/remind`).send({ channel: "SMS" });
    expect(res.status).toBe(201);
    expect(await prisma.sMSMessage.count({ where: { notificationId: res.body.data.notificationId } })).toBe(1);
  });
});

describe("bad input is a 4xx, never a 500", () => {
  it("handles malformed JSON, bad filters, bad dates, bad timezones and unknown routes", async () => {
    const owner = await registerAndOnboard(app, "RegBadInput");
    const malformed = await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(malformed.status).toBe(400);
    for (const path of [
      "/api/v1/sales?dateFrom=garbage",
      "/api/v1/sales?status=NOPE",
      "/api/v1/products?status=NOPE",
      "/api/v1/payables/aging?asOf=garbage",
      "/api/v1/debts/aging?asOf=garbage",
    ]) {
      expect((await owner.agent.get(path)).status, path).toBe(400);
    }
    expect((await owner.agent.patch("/api/v1/businesses/current").send({ timezone: "Mars/Base" })).status).toBe(400);
    const missing = await request(app).get("/api/v1/does-not-exist");
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("NOT_FOUND");
  });

  it("rejects a payment smaller than one cent", async () => {
    const owner = await registerAndOnboard(app, "RegSubCent");
    const product = await stocked(owner);
    const sale = await creditSale(owner, await makeCustomer(owner), product.id, 1);
    const res = await owner.agent.post(`/api/v1/sales/${sale.id}/payment`).send({ amount: 0.001, method: "CASH" });
    expect(res.status).toBe(400);
  });
});

describe("sessions", () => {
  it("does not refresh a session for a disabled account", async () => {
    const owner = await registerAndOnboard(app, "RegRefreshDisabled");
    expect((await owner.agent.post("/api/v1/auth/refresh")).status).toBe(200);
    await prisma.user.update({ where: { id: owner.userId }, data: { status: "DISABLED" } });
    expect((await owner.agent.post("/api/v1/auth/refresh")).status).toBe(401);
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
