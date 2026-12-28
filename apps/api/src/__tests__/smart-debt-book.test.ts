import { trustScore, gradeFor } from "@daljir/database";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { createDebtFixture, createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";

/** Trust scores and one-click debt reminders (ADR-0017). */
const app = createApp();
const DAY = 24 * 60 * 60_000;

async function shopWithCustomer(label: string) {
  const owner = await registerAndOnboard(app, label);
  const branch = await prisma.branch.findFirstOrThrow({ where: { businessId: owner.businessId } });
  const warehouse = await prisma.warehouse.findFirstOrThrow({ where: { businessId: owner.businessId } });
  const customer = await owner.agent.post("/api/v1/customers").send({ fullName: "Farah Ahmed", creditLimit: 100 });
  expect(customer.status, JSON.stringify(customer.body)).toBe(201);
  return { owner, branchId: branch.id, warehouseId: warehouse.id, customerId: customer.body.data.id as string };
}

/** A debt that was paid, on time or `daysLate` days after it was due. */
async function paidDebt(
  shop: Awaited<ReturnType<typeof shopWithCustomer>>,
  principal: string,
  dueDaysAgo: number,
  daysLate: number,
) {
  const dueDate = new Date(Date.now() - dueDaysAgo * DAY);
  const debt = await createDebtFixture({
    businessId: shop.owner.businessId,
    branchId: shop.branchId,
    warehouseId: shop.warehouseId,
    customerId: shop.customerId,
    principal,
    dueDate,
    status: "PAID",
    outstandingAmount: "0",
    amountPaid: principal,
  });
  await prisma.debtPayment.create({
    data: {
      businessId: shop.owner.businessId,
      debtId: debt.debt.id,
      amount: principal,
      method: "CASH",
      paidAt: new Date(dueDate.getTime() + daysLate * DAY - (daysLate ? 0 : DAY / 2)),
    },
  });
}

describe("trust score", () => {
  it("rewards paying on time and punishes money overdue now", () => {
    expect(trustScore({ onTime: 0, late: 0, averageLateDays: 0, overdue: 0, overdueDays: 0 })).toBeNull();
    expect(trustScore({ onTime: 5, late: 0, averageLateDays: 0, overdue: 0, overdueDays: 0 })).toBe(100);
    expect(trustScore({ onTime: 3, late: 1, averageLateDays: 12, overdue: 0, overdueDays: 0 })).toBe(81);
    expect(gradeFor(trustScore({ onTime: 2, late: 0, averageLateDays: 0, overdue: 2, overdueDays: 40 }))).toBe("RISKY");
    expect(gradeFor(null)).toBe("NEW");
  });
});

describe("Customer trust", () => {
  it("is NEW without history, GOOD after paying on time, and RISKY with money overdue", async () => {
    const shop = await shopWithCustomer("TrustShop");
    const fresh = await shop.owner.agent.get(`/api/v1/customers/${shop.customerId}/trust`);
    expect(fresh.status).toBe(200);
    expect(fresh.body.data).toMatchObject({ grade: "NEW", score: null, suggestedLimit: null, creditLimit: "100.00" });

    await paidDebt(shop, "60.00", 40, 0);
    await paidDebt(shop, "80.00", 20, 0);
    const good = (await shop.owner.agent.get(`/api/v1/customers/${shop.customerId}/trust`)).body.data;
    expect(good).toMatchObject({ grade: "GOOD", score: 100, onTime: 2, late: 0 });
    // Twice what they borrowed and repaid on average (70), in tens.
    expect(good.suggestedLimit).toBe("140.00");

    await createDebtFixture({
      businessId: shop.owner.businessId,
      branchId: shop.branchId,
      warehouseId: shop.warehouseId,
      customerId: shop.customerId,
      principal: "50.00",
      dueDate: new Date(Date.now() - 45 * DAY),
      status: "OVERDUE",
    });
    await createDebtFixture({
      businessId: shop.owner.businessId,
      branchId: shop.branchId,
      warehouseId: shop.warehouseId,
      customerId: shop.customerId,
      principal: "30.00",
      dueDate: new Date(Date.now() - 10 * DAY),
      status: "OVERDUE",
    });
    const risky = (await shop.owner.agent.get(`/api/v1/customers/${shop.customerId}/trust`)).body.data;
    expect(risky).toMatchObject({ grade: "RISKY", overdue: 2, overdueAmount: "80.00", suggestedLimit: "0.00" });
    expect(risky.reasons).toContainEqual({ code: "OVERDUE", count: 2, amount: "80.00", days: 45 });

    const list = await shop.owner.agent.get("/api/v1/customers");
    expect(list.body.data.find((row: { id: string }) => row.id === shop.customerId).trust).toEqual({
      grade: "RISKY",
      score: risky.score,
    });
  });

  it("is kept inside the business", async () => {
    const shop = await shopWithCustomer("TrustOwn");
    const other = await registerAndOnboard(app, "TrustOther");
    expect((await other.agent.get(`/api/v1/customers/${shop.customerId}/trust`)).status).toBe(404);
  });
});

describe("One-click debt reminders", () => {
  it("creates three Somali reminders once, switches channel without copies, and needs automation rights", async () => {
    const owner = await registerAndOnboard(app, "RemindShop");
    await prisma.business.update({ where: { id: owner.businessId }, data: { locale: "so" } });
    expect((await owner.agent.get("/api/v1/automation/debt-reminders")).body.data).toMatchObject({ configured: false });

    const on = await owner.agent.put("/api/v1/automation/debt-reminders").send({ channel: "WHATSAPP" });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body.data).toMatchObject({ configured: true, enabled: true, channel: "WHATSAPP" });
    const rules = await prisma.automationRule.findMany({
      where: { businessId: owner.businessId },
      include: { triggers: true, actions: true },
    });
    expect(rules.map((rule) => rule.triggers[0]!.type).sort()).toEqual([
      "INVOICE_DUE_SOON",
      "INVOICE_DUE_TODAY",
      "INVOICE_OVERDUE",
    ]);
    const template = await prisma.notificationTemplate.findFirstOrThrow({
      where: { businessId: owner.businessId, key: "debt.overdue", channel: "WHATSAPP" },
    });
    expect(template.body).toContain("waxay dhacday");

    const sms = await owner.agent.put("/api/v1/automation/debt-reminders").send({ channel: "SMS" });
    expect(sms.body.data.channel).toBe("SMS");
    expect(await prisma.automationRule.count({ where: { businessId: owner.businessId } })).toBe(3);
    expect(await prisma.automationAction.count({ where: { businessId: owner.businessId } })).toBe(3);

    const off = await owner.agent.put("/api/v1/automation/debt-reminders").send({ channel: "SMS", enabled: false });
    expect(off.body.data.enabled).toBe(false);

    const cashier = await createLimitedMember(app, owner, "RemindCashier", ["sales.create"]);
    expect((await cashier.agent.put("/api/v1/automation/debt-reminders").send({ channel: "SMS" })).status).toBe(403);
  });
});
