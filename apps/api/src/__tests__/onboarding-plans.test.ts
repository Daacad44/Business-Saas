import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";

const app = createApp();
const run = Date.now().toString(36);

async function newOwner(label: string) {
  const agent = request.agent(app);
  const res = await agent
    .post("/api/v1/auth/register")
    .send({ fullName: `${label} Owner`, email: `${label}-${run}@daljir.test`, password: `Test-only-${run}` });
  expect(res.status).toBe(201);
  return agent;
}

const business = (label: string, extra: Record<string, unknown> = {}) => ({
  name: `${label} Shop ${run}`,
  type: "PHARMACY",
  phone: "+252615550000",
  currency: "USD",
  locale: "so",
  branch: { name: "Main", code: "MAIN", address: "Hodan, Mogadishu" },
  warehouse: { name: "Main store", code: "WH1" },
  ...extra,
});

describe("Business setup: choosing a plan", () => {
  it("lists active plans with whether an owner may pick them, and honours the choice", async () => {
    const [free, trial, paid] = await Promise.all([
      prisma.subscriptionPlan.create({
        data: { code: `ob-free-${run}`, name: "Free", monthlyPrice: 0, sortOrder: 900 },
      }),
      prisma.subscriptionPlan.create({
        data: { code: `ob-trial-${run}`, name: "Growth", monthlyPrice: 15, trialDays: 14, sortOrder: 901 },
      }),
      prisma.subscriptionPlan.create({
        data: { code: `ob-paid-${run}`, name: "Enterprise", monthlyPrice: 99, sortOrder: 902 },
      }),
    ]);

    const anonymous = await request(app).get("/api/v1/subscriptions/plans");
    expect(anonymous.status).toBe(401);

    const agent = await newOwner("ob-plans");
    const plans = await agent.get("/api/v1/subscriptions/plans");
    expect(plans.status).toBe(200);
    const byCode = new Map(plans.body.data.map((row: { code: string }) => [row.code, row]));
    expect(byCode.get(free.code)).toMatchObject({ selfService: true, monthlyPrice: "0.00" });
    expect(byCode.get(trial.code)).toMatchObject({ selfService: true, trialDays: 14 });
    expect(byCode.get(paid.code)).toMatchObject({ selfService: false });

    // A paid plan without a trial is not self-service; an unknown plan does not exist.
    expect((await agent.post("/api/v1/businesses").send(business("ob-paid", { planCode: paid.code }))).status).toBe(
      403,
    );
    expect(
      (await agent.post("/api/v1/businesses").send(business("ob-none", { planCode: "no-such-plan" }))).status,
    ).toBe(404);
    expect(
      await prisma.business.count({ where: { name: { in: [`ob-paid Shop ${run}`, `ob-none Shop ${run}`] } } }),
    ).toBe(0);

    // A paid plan with a trial starts the trial on that plan; the details entered are kept.
    const created = await agent.post("/api/v1/businesses").send(business("ob-trial", { planCode: trial.code }));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const businessId = created.body.data.session.currentMembership.businessId as string;
    const subscription = await prisma.subscription.findFirstOrThrow({
      where: { businessId, endedAt: null },
      include: { plan: true },
    });
    expect(subscription.plan.code).toBe(trial.code);
    expect(subscription.status).toBe("TRIALING");
    const saved = await prisma.business.findUniqueOrThrow({ where: { id: businessId } });
    expect(saved).toMatchObject({ type: "PHARMACY", phone: "+252615550000", locale: "so" });
    expect((await prisma.branch.findFirstOrThrow({ where: { businessId } })).address).toBe("Hodan, Mogadishu");

    await prisma.subscriptionPlan.updateMany({
      where: { code: { in: [free.code, trial.code, paid.code] } },
      data: { isActive: false },
    });
  });

  it("without a plan, the default plan is used as before", async () => {
    const agent = await newOwner("ob-default");
    const created = await agent.post("/api/v1/businesses").send(business("ob-default"));
    expect(created.status).toBe(201);
    const businessId = created.body.data.session.currentMembership.businessId as string;
    const subscription = await prisma.subscription.findFirstOrThrow({
      where: { businessId, endedAt: null },
      include: { plan: true },
    });
    expect(subscription.plan.code).toBe("standard");
  });
});
