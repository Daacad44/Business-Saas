import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { buildStatement, statementPeriod } from "../modules/crm/domain/statement.js";
import { conversionCost, matchInvoice } from "../modules/procurement/domain/procurement-policy.js";
import { createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";
import { createProduct, setStock } from "./sales-test-helpers.js";

const app = createApp();
const D = (value: number) => new Prisma.Decimal(value);
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

describe("purchasing rules", () => {
  it("matches a bill only when billed, received and ordered agree", () => {
    expect(matchInvoice({ billed: D(100), received: D(100), ordered: D(100) }).status).toBe("MATCHED");
    expect(matchInvoice({ billed: D(100), received: D(100), ordered: null }).status).toBe("MATCHED");
    expect(matchInvoice({ billed: D(105), received: D(100), ordered: D(100) })).toMatchObject({ status: "VARIANCE" });
    expect(matchInvoice({ billed: D(105), received: D(100), ordered: null }).variance.toFixed(2)).toBe("5.00");
    expect(matchInvoice({ billed: D(100), received: D(100), ordered: D(90) }).status).toBe("VARIANCE");
  });
  it("picks the conversion cost: given, then estimate, then cost price", () => {
    expect(conversionCost(D(3), D(2), D(1))?.toFixed(2)).toBe("3.00");
    expect(conversionCost(undefined, D(2), D(1))?.toFixed(2)).toBe("2.00");
    expect(conversionCost(undefined, null, D(0))).toBeNull();
  });
  it("reads statement days in the business's time zone", () => {
    const period = statementPeriod({ from: "2026-12-01", to: "2026-12-25", timeZone: "Africa/Mogadishu" });
    expect(period.start.toISOString()).toBe("2026-11-30T21:00:00.000Z");
    expect(period.end.toISOString()).toBe("2026-12-25T21:00:00.000Z");
    const defaults = statementPeriod({ timeZone: "Africa/Mogadishu" }, new Date("2026-12-31T22:30:00Z"));
    expect(defaults).toMatchObject({ from: "2027-01-01", to: "2027-01-01" });
  });
  it("runs a statement balance line by line", () => {
    const statement = buildStatement(D(10), [
      { date: new Date(2), type: "PAYMENT", reference: "b", description: null, debit: D(0), credit: D(5) },
      { date: new Date(1), type: "SALE", reference: "a", description: null, debit: D(20), credit: D(0) },
    ]);
    expect(statement.lines.map((line) => line.balance.toFixed(2))).toEqual(["30.00", "25.00"]);
    expect(statement.closingBalance.toFixed(2)).toBe("25.00");
  });
});

describe("Purchase requests", () => {
  it("goes from a staff request, through approval, to a purchase order", async () => {
    const owner = await registerAndOnboard(app, "PrqFlow");
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "5.00", costPrice: "2.00" });
    const supplier = await owner.agent.post("/api/v1/suppliers").send({ name: "Flour Mill" });
    const clerk = await createLimitedMember(app, owner, "PrqClerk", ["purchases.create", "purchases.read"]);

    const created = await clerk.agent.post("/api/v1/purchase-requests").send({
      warehouseId: owner.warehouseId,
      items: [{ productId: product.id, quantity: 30, estimatedUnitCost: 2.5 }],
      notes: "Running low before Ramadan",
    });
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe("DRAFT");
    expect(created.body.data.estimatedTotal).toBe("75.00");
    const id = created.body.data.id as string;

    expect((await clerk.agent.post(`/api/v1/purchase-requests/${id}/submit`).send({})).body.data.status).toBe(
      "SUBMITTED",
    );
    // The clerk cannot approve, and a submitted request can no longer be edited.
    expect((await clerk.agent.post(`/api/v1/purchase-requests/${id}/approve`).send({})).status).toBe(403);
    expect((await clerk.agent.patch(`/api/v1/purchase-requests/${id}`).send({ notes: "x" })).status).toBe(409);

    const approved = await owner.agent.post(`/api/v1/purchase-requests/${id}/approve`).send({ note: "Fine" });
    expect(approved.body.data.status).toBe("APPROVED");
    expect(approved.body.data.decisionNote).toBe("Fine");

    const converted = await clerk.agent
      .post(`/api/v1/purchase-requests/${id}/convert`)
      .send({ supplierId: supplier.body.data.id });
    expect(converted.status).toBe(200);
    expect(converted.body.data.status).toBe("CONVERTED");
    const order = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: converted.body.data.purchaseOrderId },
      include: { items: true },
    });
    expect(order.status).toBe("DRAFT");
    expect(order.totalAmount.toFixed(2)).toBe("75.00");
    expect(order.items[0]?.unitCost.toFixed(2)).toBe("2.50");

    const again = await clerk.agent
      .post(`/api/v1/purchase-requests/${id}/convert`)
      .send({ supplierId: supplier.body.data.id });
    expect(again.status).toBe(409);
  });

  it("does not let a manager approve their own request", async () => {
    const owner = await registerAndOnboard(app, "PrqSelf");
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "5.00" });
    const manager = await createLimitedMember(app, owner, "PrqManager", [
      "purchases.create",
      "purchases.read",
      "purchases.approve",
    ]);
    const created = await manager.agent.post("/api/v1/purchase-requests").send({
      warehouseId: owner.warehouseId,
      items: [{ productId: product.id, quantity: 1 }],
    });
    await manager.agent.post(`/api/v1/purchase-requests/${created.body.data.id}/submit`).send({});
    const own = await manager.agent.post(`/api/v1/purchase-requests/${created.body.data.id}/approve`).send({});
    expect(own.status).toBe(403);
    const rejected = await owner.agent
      .post(`/api/v1/purchase-requests/${created.body.data.id}/reject`)
      .send({ note: "Not needed" });
    expect(rejected.body.data.status).toBe("REJECTED");
  });
});

describe("Supplier invoices and supplier statements", () => {
  it("matches bills, holds differences for approval, and keeps the statement equal to the balance", async () => {
    const owner = await registerAndOnboard(app, "SupInv");
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "9.00" });
    const supplier = await owner.agent.post("/api/v1/suppliers").send({ name: "Sugar Co" });
    const supplierId = supplier.body.data.id as string;
    const order = await owner.agent.post("/api/v1/purchase-orders").send({
      supplierId,
      warehouseId: owner.warehouseId,
      items: [{ productId: product.id, quantity: 20, unitCost: 5 }],
    });
    await owner.agent.post(`/api/v1/purchase-orders/${order.body.data.id}/approve`);

    const first = await owner.agent.post("/api/v1/purchases").send({
      purchaseOrderId: order.body.data.id,
      supplierId,
      warehouseId: owner.warehouseId,
      items: [{ productId: product.id, quantity: 10, unitCost: 5 }],
    });
    const second = await owner.agent.post("/api/v1/purchases").send({
      purchaseOrderId: order.body.data.id,
      supplierId,
      warehouseId: owner.warehouseId,
      items: [{ productId: product.id, quantity: 10, unitCost: 5 }],
    });

    const matched = await owner.agent.post("/api/v1/supplier-invoices").send({
      purchaseId: first.body.data.id,
      invoiceNumber: "SC-001",
      invoiceDate: new Date().toISOString(),
      dueDate: inDays(30),
      billedAmount: 50,
    });
    expect(matched.status).toBe(201);
    expect(matched.body.data.status).toBe("MATCHED");
    expect(matched.body.data.orderedAmount).toBe("50.00");

    const dup = await owner.agent.post("/api/v1/supplier-invoices").send({
      purchaseId: second.body.data.id,
      invoiceNumber: "SC-001",
      invoiceDate: new Date().toISOString(),
      billedAmount: 50,
    });
    expect(dup.status).toBe(409);

    // The supplier bills 4.00 more for transport.
    const over = await owner.agent.post("/api/v1/supplier-invoices").send({
      purchaseId: second.body.data.id,
      invoiceNumber: "SC-002",
      invoiceDate: new Date().toISOString(),
      billedAmount: 54,
    });
    expect(over.body.data.status).toBe("VARIANCE");
    expect(over.body.data.variance).toBe("4.00");
    let balance = await prisma.supplier.findUniqueOrThrow({ where: { id: supplierId } });
    expect(balance.currentBalance.toFixed(2)).toBe("100.00");

    const approved = await owner.agent.post(`/api/v1/supplier-invoices/${over.body.data.id}/approve`).send({});
    expect(approved.body.data.status).toBe("APPROVED");
    balance = await prisma.supplier.findUniqueOrThrow({ where: { id: supplierId } });
    expect(balance.currentBalance.toFixed(2)).toBe("104.00");
    expect((await owner.agent.post(`/api/v1/supplier-invoices/${over.body.data.id}/approve`).send({})).status).toBe(
      409,
    );

    // Pay 30, return 2 units (10.00).
    await owner.agent.post(`/api/v1/suppliers/${supplierId}/payments`).send({ amount: 30, method: "EVC_PLUS" });
    const firstItem = first.body.data.items[0].id as string;
    const ret = await owner.agent
      .post(`/api/v1/purchases/${first.body.data.id}/returns`)
      .send({ items: [{ purchaseItemId: firstItem, quantity: 2 }] });
    expect(ret.status).toBe(201);

    const statement = await owner.agent.get(`/api/v1/suppliers/${supplierId}/statement`);
    expect(statement.status).toBe(200);
    expect(statement.body.data.lines.map((line: { type: string }) => line.type)).toEqual([
      "PURCHASE",
      "PURCHASE",
      "SUPPLIER_PAYMENT",
      "PURCHASE_RETURN",
    ]);
    expect(statement.body.data.closingBalance).toBe("64.00");
    balance = await prisma.supplier.findUniqueOrThrow({ where: { id: supplierId } });
    expect(balance.currentBalance.toFixed(2)).toBe(statement.body.data.closingBalance);
  });
});

describe("Customer statements and groups", () => {
  it("shows sales, returns and payments, ending at the customer's balance", async () => {
    const owner = await registerAndOnboard(app, "CustStmt");
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "25.00" });
    await setStock({
      businessId: owner.businessId,
      warehouseId: owner.warehouseId,
      productId: product.id,
      quantity: "20",
      userId: owner.userId,
    });
    const customer = await owner.agent.post("/api/v1/customers").send({ fullName: "Ayaan", creditLimit: 500 });
    const customerId = customer.body.data.id as string;

    const credit = await owner.agent.post("/api/v1/sales").send({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      customerId,
      type: "CREDIT",
      dueDate: inDays(30),
      items: [{ productId: product.id, quantity: 4 }],
    });
    await owner.agent.post("/api/v1/sales").send({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      customerId,
      type: "CASH",
      items: [{ productId: product.id, quantity: 1 }],
    });
    await owner.agent.post(`/api/v1/debts/${credit.body.data.debt.id}/payments`).send({ amount: 40, method: "ZAAD" });
    await owner.agent
      .post(`/api/v1/sales/${credit.body.data.id}/return`)
      .send({ items: [{ saleItemId: credit.body.data.items[0].id, quantity: 1 }] });

    const res = await owner.agent.get(`/api/v1/customers/${customerId}/statement`);
    expect(res.status).toBe(200);
    expect(res.body.data.openingBalance).toBe("0.00");
    expect(res.body.data.totalDebit).toBe("125.00");
    const refreshed = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect(res.body.data.closingBalance).toBe(refreshed.currentBalance.toFixed(2));
    expect(res.body.data.closingBalance).toBe("35.00");

    // A later period starts from that balance with nothing in it.
    // "Tomorrow" in the business's time zone: the statement's own "to" is today there.
    const [year, month, day] = (res.body.data.to as string).split("-").map(Number) as [number, number, number];
    const tomorrow = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
    const later = await owner.agent.get(`/api/v1/customers/${customerId}/statement?from=${tomorrow}&to=${tomorrow}`);
    expect(later.body.data.openingBalance).toBe("35.00");
    expect(later.body.data.lines).toHaveLength(0);

    // A cashier sees customers but not balances.
    const cashier = await createLimitedMember(app, owner, "StmtCashier", ["customers.read", "sales.create"]);
    expect((await cashier.agent.get(`/api/v1/customers/${customerId}/statement`)).status).toBe(403);
  });

  it("groups customers within one business", async () => {
    const owner = await registerAndOnboard(app, "CustGroups");
    const other = await registerAndOnboard(app, "CustGroupsOther");
    const group = await owner.agent.post("/api/v1/customer-groups").send({ name: "Wholesale" });
    expect(group.status).toBe(201);
    expect((await owner.agent.post("/api/v1/customer-groups").send({ name: "wholesale" })).status).toBe(409);

    const customer = await owner.agent
      .post("/api/v1/customers")
      .send({ fullName: "Bakaal Shop", groupId: group.body.data.id });
    expect(customer.status).toBe(201);
    expect(customer.body.data.groupId).toBe(group.body.data.id);
    await owner.agent.post("/api/v1/customers").send({ fullName: "Walk-in Ali" });

    const filtered = await owner.agent.get(`/api/v1/customers?groupId=${group.body.data.id}`);
    expect(filtered.body.data).toHaveLength(1);
    const groups = await owner.agent.get("/api/v1/customer-groups");
    expect(groups.body.data[0].customerCount).toBe(1);

    // Another business cannot use this group.
    expect(
      (await other.agent.post("/api/v1/customers").send({ fullName: "Xasan", groupId: group.body.data.id })).status,
    ).toBe(404);

    await owner.agent.patch(`/api/v1/customer-groups/${group.body.data.id}`).send({ status: "ARCHIVED" });
    expect(
      (await owner.agent.post("/api/v1/customers").send({ fullName: "Late", groupId: group.body.data.id })).status,
    ).toBe(409);
  });
});
