import { forecastDemand, reorderAdvice, robustStats } from "@daljir/database";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { env } from "../lib/env.js";
import { prisma } from "../lib/prisma.js";
import { setClaudeFetch } from "../modules/assistant/application/claude-engine.js";
import { createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";
import { createProduct } from "./sales-test-helpers.js";

const app = createApp();
const DAY = 86_400_000;
type Owner = Awaited<ReturnType<typeof registerAndOnboard>>;

describe("Forecast and reorder math", () => {
  it("forecasts steady demand with high confidence and follows the week's shape", () => {
    const flat = forecastDemand(
      Array.from({ length: 56 }, () => 5),
      0,
      14,
    );
    expect(flat.dailyAverage).toBeCloseTo(5, 1);
    expect(flat.total).toBeCloseTo(70, 0);
    expect(flat.confidence).toBe("high");

    // Busy Fridays (weekday 4): three times the other days.
    const shaped = forecastDemand(
      Array.from({ length: 56 }, (_, day) => (day % 7 === 4 ? 9 : 3)),
      0,
      7,
    );
    expect(shaped.daily[4]! / shaped.daily[0]!).toBeGreaterThan(2.5);

    const none = forecastDemand(
      Array.from({ length: 56 }, () => 0),
      0,
      14,
    );
    expect(none).toMatchObject({ total: 0, confidence: "low" });
  });

  it("orders before stock runs out, and not when there is enough", () => {
    const low = reorderAdvice({
      available: 10,
      onOrder: 0,
      dailyDemand: 2,
      dailyStdDev: 1,
      leadTimeDays: 7,
      coverDays: 14,
    });
    expect(low.risk).toBe("HIGH");
    expect(low.daysOfCover).toBe(5);
    expect(low.suggestedQuantity).toBeGreaterThanOrEqual(32);
    const ordered = reorderAdvice({
      available: 10,
      onOrder: 60,
      dailyDemand: 2,
      dailyStdDev: 1,
      leadTimeDays: 7,
      coverDays: 14,
    });
    expect(ordered.suggestedQuantity).toBe(0);
    const plenty = reorderAdvice({
      available: 200,
      onOrder: 0,
      dailyDemand: 2,
      dailyStdDev: 1,
      leadTimeDays: 7,
      coverDays: 14,
    });
    expect(plenty).toMatchObject({ risk: "OK", suggestedQuantity: 0 });
    expect(
      reorderAdvice({ available: 0, onOrder: 0, dailyDemand: 1, dailyStdDev: 0, leadTimeDays: 7, coverDays: 7 }).risk,
    ).toBe("OUT");
  });

  it("measures spread without being fooled by one odd day", () => {
    const { median, mad } = robustStats([10, 11, 9, 10, 12, 10, 500]);
    expect(median).toBe(10);
    expect(mad).toBeLessThan(5);
  });
});

/**
 * A shop that bought 50 of a product and sold 2 a day for the last 20 days,
 * leaving 10: it will run out before a 7-day delivery arrives.
 */
async function shopWithHistory(label: string) {
  const owner = await registerAndOnboard(app, label);
  const product = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00", costPrice: "6.00" });
  const supplier = await owner.agent.post("/api/v1/suppliers").send({ name: `${label} Wholesale` });
  const receipt = await owner.agent.post("/api/v1/purchases").send({
    supplierId: supplier.body.data.id,
    warehouseId: owner.warehouseId,
    items: [{ productId: product.id, quantity: 50, unitCost: 6 }],
  });
  expect(receipt.status, JSON.stringify(receipt.body)).toBe(201);
  for (let day = 20; day >= 1; day -= 1) {
    const sale = await owner.agent.post("/api/v1/sales").send({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      type: "CASH",
      items: [{ productId: product.id, quantity: 2 }],
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    await prisma.sale.update({ where: { id: sale.body.data.id }, data: { soldAt: new Date(Date.now() - day * DAY) } });
  }
  return { owner, product, supplierId: supplier.body.data.id as string };
}

describe("Stock intelligence", () => {
  let shop: Awaited<ReturnType<typeof shopWithHistory>>;
  beforeAll(async () => {
    shop = await shopWithHistory("P9Stock");
  });

  it("forecasts the product and advises ordering it from the last supplier", async () => {
    const forecast = await shop.owner.agent.get("/api/v1/intelligence/forecast?horizon=14");
    expect(forecast.status).toBe(200);
    const row = forecast.body.data.find((item: { productId: string }) => item.productId === shop.product.id);
    expect(row.dailyAverage).toBeGreaterThan(1.5);
    expect(row.dailyAverage).toBeLessThan(2.5);
    expect(row.history).toHaveLength(56);

    const reorder = await shop.owner.agent.get("/api/v1/intelligence/reorder?leadTimeDays=7&coverDays=14");
    const advice = reorder.body.data.find((item: { productId: string }) => item.productId === shop.product.id);
    expect(advice).toMatchObject({ available: 10, risk: "HIGH", supplierId: shop.supplierId, unitCost: "6.00" });
    expect(advice.suggestedQuantity).toBeGreaterThan(20);
  });

  it("turns advice into a draft purchase order only for people who may buy", async () => {
    const viewer = await createLimitedMember(app, shop.owner, "P9StockViewer", ["inventory.read"]);
    const body = {
      supplierId: shop.supplierId,
      warehouseId: shop.owner.warehouseId,
      items: [{ productId: shop.product.id, quantity: 40, unitCost: 6 }],
    };
    expect((await viewer.agent.post("/api/v1/intelligence/reorder/purchase-orders").send(body)).status).toBe(403);
    const created = await shop.owner.agent.post("/api/v1/intelligence/reorder/purchase-orders").send(body);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data.status).toBe("DRAFT");
    const audit = await prisma.auditLog.findFirst({
      where: { businessId: shop.owner.businessId, action: "intelligence.reorder_draft" },
    });
    expect(audit?.entityId).toBe(created.body.data.id);
  });
});

describe("Sales insights", () => {
  it("agree with the profit report and follow the caller's branches", async () => {
    const shop = await shopWithHistory("P9Insights");
    const insights = await shop.owner.agent.get("/api/v1/intelligence/insights?days=30");
    expect(insights.status).toBe(200);
    const { current } = insights.body.data;
    expect(current.transactions).toBe(20);
    expect(current.netRevenue).toBe("400.00");
    const profit = await shop.owner.agent.get(
      `/api/v1/reports/profit?startDate=${encodeURIComponent(current.start)}&endDate=${encodeURIComponent(current.end)}`,
    );
    expect(current.grossProfit).toBe(profit.body.data.totals.grossProfit);
    expect(insights.body.data.highlights.map((h: { key: string }) => h.key)).toContain("margin");

    // A manager of another branch sees none of these sales.
    const branch = await shop.owner.agent
      .post("/api/v1/branches")
      .send({ name: "Second", code: `S${Date.now() % 1000}` });
    const manager = await createLimitedMember(app, shop.owner, "P9InsightsManager", ["reports.read"]);
    const list = await shop.owner.agent.get("/api/v1/employees");
    const employee = list.body.data.find((row: { email: string }) => row.email === manager.email.toLowerCase());
    await shop.owner.agent
      .put(`/api/v1/employees/${employee.id}/assignments`)
      .send({ branchIds: [branch.body.data.id] });
    const scoped = await manager.agent.get("/api/v1/intelligence/insights?days=30");
    expect(scoped.body.data.current.transactions).toBe(0);
  });
});

describe("Anomaly findings", () => {
  it("flags a heavy discount once, and a person reviews it", async () => {
    const owner = await registerAndOnboard(app, "P9Findings");
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "100.00" });
    await prisma.product.update({ where: { id: product.id }, data: { trackStock: false } });
    const sale = await owner.agent.post("/api/v1/sales").send({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      type: "CASH",
      discountAmount: 60,
      items: [{ productId: product.id, quantity: 1 }],
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);

    const first = await owner.agent.post("/api/v1/intelligence/findings/scan").send({});
    expect(first.body.data.created).toBeGreaterThanOrEqual(1);
    const again = await owner.agent.post("/api/v1/intelligence/findings/scan").send({});
    expect(again.body.data.created).toBe(0);

    const findings = await owner.agent.get("/api/v1/intelligence/findings?status=OPEN");
    const discount = findings.body.data.find((row: { kind: string }) => row.kind === "HIGH_DISCOUNT");
    expect(discount).toMatchObject({ severity: "HIGH", subjectId: sale.body.data.id, metrics: { percent: 60 } });

    const reviewed = await owner.agent
      .patch(`/api/v1/intelligence/findings/${discount.id}`)
      .send({ status: "DISMISSED", note: "Staff discount, approved" });
    expect(reviewed.status).toBe(200);
    const after = await owner.agent.get("/api/v1/intelligence/findings?status=DISMISSED");
    expect(after.body.data[0]).toMatchObject({ id: discount.id, note: "Staff discount, approved" });
    expect(after.body.data[0].reviewedByName).toBeTruthy();

    const other = await registerAndOnboard(app, "P9FindingsOther");
    expect(
      (await other.agent.patch(`/api/v1/intelligence/findings/${discount.id}`).send({ status: "RESOLVED" })).status,
    ).toBe(404);
  });
});

describe("AI assistant", () => {
  let shop: Awaited<ReturnType<typeof shopWithHistory>>;
  beforeAll(async () => {
    shop = await shopWithHistory("P9Assistant");
  });
  afterEach(() => {
    setClaudeFetch(null);
    env.ANTHROPIC_API_KEY = undefined;
  });

  async function ask(agent: Owner["agent"], content: string, locale = "en", conversationId?: string) {
    const path = conversationId
      ? `/api/v1/assistant/conversations/${conversationId}/messages`
      : "/api/v1/assistant/conversations";
    return agent.post(path).send({ content, locale });
  }

  it("answers from the same figures as the reports, in English and Somali", async () => {
    const sales = await ask(shop.owner.agent, "How were sales in the last week?");
    expect(sales.status, JSON.stringify(sales.body)).toBe(201);
    const answer = sales.body.data.messages[1];
    expect(answer).toMatchObject({ role: "ASSISTANT", engine: "rules" });
    expect(answer.toolCalls[0]).toMatchObject({ name: "sales_summary", input: { period: "last_7_days" } });
    expect(answer.content).toContain("USD 120.00"); // 6 days × 2 × 10.00 in the window

    const reorder = await ask(shop.owner.agent, "What should I reorder?", "en", sales.body.data.conversation.id);
    expect(reorder.body.data.messages[1].content).toMatch(/need attention/);

    const somali = await ask(shop.owner.agent, "Maxaan dalbadaa? Alaabta kayd yar", "so");
    expect(somali.body.data.messages[1].content).toMatch(/alaab ayaa u baahan fiiro/);
  });

  it("respects permissions: no tool beyond what the person may see", async () => {
    const stockOnly = await createLimitedMember(app, shop.owner, "P9AssistantStock", ["ai.use", "inventory.read"]);
    const reply = await ask(stockOnly.agent, "How were sales today?");
    expect(reply.body.data.messages[1].content).toBe("You do not have permission to see that.");
    expect(reply.body.data.messages[1].toolCalls).toEqual([]);

    const cashier = await createLimitedMember(app, shop.owner, "P9AssistantCashier", ["sales.create"]);
    expect((await ask(cashier.agent, "How were sales today?")).status).toBe(403);

    // Conversations are private to the person who had them.
    const mine = await ask(shop.owner.agent, "Sales today?");
    expect(
      (await stockOnly.agent.get(`/api/v1/assistant/conversations/${mine.body.data.conversation.id}`)).status,
    ).toBe(404);
  });

  it("proposes a purchase order that is only created when confirmed, once", async () => {
    const reply = await ask(shop.owner.agent, "Please create a purchase order for what I need to reorder");
    const proposal = reply.body.data.messages[1].proposal;
    expect(proposal).toMatchObject({ kind: "PURCHASE_ORDER", status: "PROPOSED" });
    expect(proposal.payload.supplierId).toBe(shop.supplierId);
    expect(reply.body.data.messages[1].content).toMatch(/Nothing is created until you press Confirm/);
    const before = await prisma.purchaseOrder.count({ where: { businessId: shop.owner.businessId } });

    const confirmed = await shop.owner.agent.post(`/api/v1/assistant/proposals/${proposal.id}/confirm`).send({});
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(confirmed.body.data).toMatchObject({ status: "CONFIRMED" });
    const order = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: confirmed.body.data.resultRef } });
    expect(order.status).toBe("DRAFT");
    expect(await prisma.purchaseOrder.count({ where: { businessId: shop.owner.businessId } })).toBe(before + 1);
    expect((await shop.owner.agent.post(`/api/v1/assistant/proposals/${proposal.id}/confirm`).send({})).status).toBe(
      409,
    );

    // Without purchases.create there is nothing to propose.
    const planner = await createLimitedMember(app, shop.owner, "P9AssistantPlanner", ["ai.use", "inventory.read"]);
    const refused = await ask(planner.agent, "Create a purchase order for the reorder list");
    expect(refused.body.data.messages[1].proposal).toBeNull();

    // Rejected proposals cannot be confirmed later.
    const second = await ask(shop.owner.agent, "Draft a purchase order for restocking");
    const id = second.body.data.messages[1].proposal?.id;
    if (id) {
      expect((await shop.owner.agent.post(`/api/v1/assistant/proposals/${id}/reject`).send({})).body.data.status).toBe(
        "REJECTED",
      );
      expect((await shop.owner.agent.post(`/api/v1/assistant/proposals/${id}/confirm`).send({})).status).toBe(409);
    }
  });

  it("with Claude: runs the chosen tools as the person, and falls back to rules when Claude fails", async () => {
    env.ANTHROPIC_API_KEY = "test-key";
    const requests: Array<{ tools: Array<{ name: string }>; messages: unknown[] }> = [];
    let round = 0;
    setClaudeFetch(async (_url, init) => {
      const body = JSON.parse(init.body) as { tools: Array<{ name: string }>; messages: unknown[] };
      requests.push(body);
      round += 1;
      const reply =
        round === 1
          ? {
              stop_reason: "tool_use",
              content: [{ type: "tool_use", id: "tu_1", name: "sales_summary", input: { period: "last_30_days" } }],
            }
          : { stop_reason: "end_turn", content: [{ type: "text", text: "You sold USD 400.00 in the last 30 days." }] };
      return { ok: true, status: 200, json: async () => reply };
    });
    const reply = await ask(shop.owner.agent, "How much did we sell this month?");
    expect(reply.body.data.messages[1]).toMatchObject({
      engine: "claude",
      content: "You sold USD 400.00 in the last 30 days.",
      toolCalls: [{ name: "sales_summary", input: { period: "last_30_days" } }],
    });
    const toolResult = JSON.stringify(requests[1]!.messages.at(-1));
    expect(toolResult).toContain('\\"netSales\\":\\"400.00\\"');

    // Claude only sees tools the person may use.
    const stockOnly = await createLimitedMember(app, shop.owner, "P9AssistantClaudeStock", [
      "ai.use",
      "inventory.read",
    ]);
    requests.length = 0;
    round = 1;
    await ask(stockOnly.agent, "Anything to reorder?");
    expect(requests[0]!.tools.map((tool) => tool.name).sort()).toEqual(["demand_forecast", "reorder_advice"]);

    setClaudeFetch(async () => ({ ok: false, status: 529, json: async () => ({}) }));
    const fallback = await ask(shop.owner.agent, "How were sales today?");
    expect(fallback.body.data.messages[1].engine).toBe("rules");
  });

  it("limits how many questions one person asks per day", async () => {
    const limit = env.AI_DAILY_MESSAGE_LIMIT;
    const person = await createLimitedMember(app, shop.owner, "P9AssistantLimit", ["ai.use", "reports.read"]);
    env.AI_DAILY_MESSAGE_LIMIT = 2;
    try {
      expect((await ask(person.agent, "Sales today?")).status).toBe(201);
      expect((await ask(person.agent, "Sales today?")).status).toBe(201);
      const third = await ask(person.agent, "Sales today?");
      expect(third.status).toBe(429);
      expect(third.body.error.code).toBe("AI_LIMIT_REACHED");
    } finally {
      env.AI_DAILY_MESSAGE_LIMIT = limit;
    }
  });
});
