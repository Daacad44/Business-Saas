import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { hashToken } from "../lib/tokens.js";
import { subscriptionAccess } from "../modules/subscriptions/domain/subscription-policy.js";
import { addMemberWithRole } from "../modules/reports/__test-support__/fixtures.js";
import { createSuperAdminAgent } from "./admin-test-helpers.js";
import { password, registerAndOnboard } from "./customers-test-helpers.js";
import { createProduct, setStock } from "./sales-test-helpers.js";

const app = createApp();
type Owner = Awaited<ReturnType<typeof registerAndOnboard>>;

function newBusiness(name: string, type = "PHARMACY") {
  // Business names are unique across the platform, so each run gets its own.
  const unique = `${name} ${Math.random().toString(36).slice(2, 8)}`;
  return { name: unique, type, branch: { name: "Main", code: "MAIN" }, warehouse: { name: "Main", code: "WH1" } };
}

async function putOnPlan(owner: Owner, limits: Record<string, number>, features?: string[]) {
  const code = `t-${randomUUID().slice(0, 8)}`;
  const plan = await prisma.subscriptionPlan.create({
    data: {
      code,
      name: code,
      ...limits,
      entitlements: {
        create: (features ?? ["products", "inventory", "sales", "customers"]).map((feature) => ({ feature })),
      },
    },
  });
  await prisma.subscription.updateMany({
    where: { businessId: owner.businessId, endedAt: null },
    data: { planId: plan.id },
  });
}

describe("one account, several businesses", () => {
  it("creates a second business, switches, and keeps data and roles apart", async () => {
    const owner = await registerAndOnboard(app, "MultiBiz");
    await createProduct({ businessId: owner.businessId, sellingPrice: "5.00" });

    const second = await owner.agent.post("/api/v1/businesses").send(newBusiness("Second Pharmacy"));
    expect(second.status).toBe(201);
    const secondId = second.body.data.business.id as string;
    expect(second.body.data.session.memberships).toHaveLength(2);
    expect(second.body.data.session.currentMembership.businessId).toBe(secondId);
    expect((await owner.agent.get("/api/v1/products")).body.data).toHaveLength(0);

    const back = await owner.agent.post("/api/v1/auth/switch-business").send({ businessId: owner.businessId });
    expect(back.body.data.currentMembership.businessId).toBe(owner.businessId);
    expect((await owner.agent.get("/api/v1/products")).body.data).toHaveLength(1);

    // The choice is remembered on another device...
    const other = request.agent(app);
    const login = await other.post("/api/v1/auth/login").send({ email: owner.email, password });
    expect(login.body.data.currentMembership.businessId).toBe(owner.businessId);
    // ...but it is a preference, not a grant.
    await prisma.membership.updateMany({
      where: { businessId: owner.businessId, userId: owner.userId },
      data: { status: "DISABLED" },
    });
    expect((await other.get("/api/v1/auth/me")).body.data.currentMembership.businessId).toBe(secondId);
    expect((await other.get("/api/v1/products")).body.data).toHaveLength(0);
  });

  it("refuses to switch into a business the user does not belong to", async () => {
    const a = await registerAndOnboard(app, "SwitchA");
    const b = await registerAndOnboard(app, "SwitchB");
    expect((await a.agent.post("/api/v1/auth/switch-business").send({ businessId: b.businessId })).status).toBe(403);
    expect((await a.agent.post("/api/v1/auth/switch-business").send({ businessId: "not-an-id" })).status).toBe(400);
  });

  it("ignores a forged business cookie", async () => {
    const a = await registerAndOnboard(app, "ForgeA");
    const b = await registerAndOnboard(app, "ForgeB");
    await createProduct({ businessId: b.businessId, sellingPrice: "5.00" });
    const login = await request(app).post("/api/v1/auth/login").send({ email: a.email, password });
    const access = (login.headers["set-cookie"] as unknown as string[])
      .find((c) => c.startsWith("daljir_at="))!
      .split(";")[0];
    const res = await request(app).get("/api/v1/products").set("Cookie", `${access}; daljir_bid=${b.businessId}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });
});

describe("industry templates", () => {
  it("publishes one template per industry in the blueprint", async () => {
    const owner = await registerAndOnboard(app, "TemplateList");
    const res = await owner.agent.get("/api/v1/business-templates");
    expect(res.body.data).toHaveLength(12);
  });

  it("copies the template into the business, and a newer version does not touch that copy", async () => {
    const owner = await registerAndOnboard(app, "TemplateCopy");
    const created = await owner.agent.post("/api/v1/businesses").send(newBusiness("Copy Pharmacy"));
    const businessId = created.body.data.business.id as string;
    const units = (await owner.agent.get("/api/v1/units")).body.data as Array<{ symbol: string }>;
    expect(units.map((unit) => unit.symbol)).toContain("tab");
    const before = await prisma.businessSettings.findUniqueOrThrow({ where: { businessId } });
    expect(before.extra).toMatchObject({ tracking: { batch: true, expiry: true } });

    const template = await prisma.businessTemplate.findUniqueOrThrow({ where: { code: "pharmacy" } });
    const next = await prisma.businessTemplateVersion.create({
      data: {
        templateId: template.id,
        version: 9999,
        status: "PUBLISHED",
        configuration: {
          modules: ["products"],
          units: [],
          categories: [],
          productAttributes: [],
          tracking: { batch: false, expiry: false, serial: false },
        },
      },
    });
    try {
      expect(await prisma.businessSettings.findUniqueOrThrow({ where: { businessId } })).toEqual(before);
    } finally {
      await prisma.businessTemplateVersion.delete({ where: { id: next.id } });
    }
  });
});

describe("subscriptions and modules", () => {
  it("decides access from the dates", () => {
    const now = new Date("2026-06-15T00:00:00Z");
    const past = new Date("2026-06-01T00:00:00Z");
    const future = new Date("2026-07-01T00:00:00Z");
    const base = { trialEndsAt: null, currentPeriodEnd: null, graceEndsAt: null };
    expect(subscriptionAccess({ ...base, status: "ACTIVE" }, now)).toBe("ACTIVE");
    expect(subscriptionAccess({ ...base, status: "TRIALING", trialEndsAt: future }, now)).toBe("ACTIVE");
    expect(subscriptionAccess({ ...base, status: "TRIALING", trialEndsAt: past, graceEndsAt: future }, now)).toBe(
      "GRACE",
    );
    expect(subscriptionAccess({ ...base, status: "ACTIVE", currentPeriodEnd: past, graceEndsAt: past }, now)).toBe(
      "READ_ONLY",
    );
    expect(subscriptionAccess({ ...base, status: "CANCELLED", currentPeriodEnd: future }, now)).toBe("ACTIVE");
    expect(subscriptionAccess({ ...base, status: "CANCELLED" }, now)).toBe("READ_ONLY");
    expect(subscriptionAccess({ ...base, status: "EXPIRED", currentPeriodEnd: future }, now)).toBe("READ_ONLY");
  });

  it("makes an ended subscription read-only without hiding data", async () => {
    const owner = await registerAndOnboard(app, "SubEnded");
    await prisma.subscription.updateMany({ where: { businessId: owner.businessId }, data: { status: "EXPIRED" } });
    expect((await owner.agent.get("/api/v1/products")).status).toBe(200);
    const write = await owner.agent.post("/api/v1/units").send({ name: "Pack", symbol: "pk" });
    expect(write.status).toBe(402);
    expect(write.body.error.code).toBe("SUBSCRIPTION_INACTIVE");
  });

  it("enforces plan limits even when requests race for the last place", async () => {
    const owner = await registerAndOnboard(app, "SubLimit");
    await putOnPlan(owner, { maxProducts: 2 });
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        owner.agent.post("/api/v1/products").send({ name: `P${i}`, sku: `LIM-${i}`, sellingPrice: 1 }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status === 402)).toHaveLength(4);
  });

  it("blocks a module that is switched off or not in the plan", async () => {
    const owner = await registerAndOnboard(app, "ModuleOff");
    expect((await owner.agent.get("/api/v1/expenses")).status).toBe(200);
    await owner.agent
      .patch("/api/v1/businesses/current/settings")
      .send({ enabledModules: ["products", "sales", "reports"] });
    const off = await owner.agent.get("/api/v1/expenses");
    expect(off.status).toBe(403);
    expect(off.body.error.code).toBe("MODULE_DISABLED");
    await putOnPlan(owner, {}, ["products", "sales"]);
    expect((await owner.agent.get("/api/v1/reports/dashboard")).status).toBe(403);
    expect((await owner.agent.get("/api/v1/auth/me")).body.data.currentMembership.modules).toEqual([
      "products",
      "sales",
    ]);
  });

  it("lets only a platform admin change a plan, keeps history and audits it", async () => {
    const owner = await registerAndOnboard(app, "SubAdmin");
    const admin = await createSuperAdminAgent(app, "sub-admin-root");
    const code = `pro-${randomUUID().slice(0, 6)}`;
    const plan = { code, name: "Pro", monthlyPrice: 10, features: ["products", "sales"] };
    expect((await owner.agent.post("/api/v1/admin/subscription-plans").send(plan)).status).toBe(403);
    expect((await admin.agent.post("/api/v1/admin/subscription-plans").send(plan)).status).toBe(201);
    const changed = await admin.agent
      .post(`/api/v1/admin/businesses/${owner.businessId}/subscription`)
      .send({ planCode: code, reason: "Signed contract" });
    expect(changed.status).toBe(201);
    const current = await owner.agent.get("/api/v1/subscriptions/current");
    expect(current.body.data.plan.code).toBe(code);
    expect(current.body.data.history).toHaveLength(2);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { businessId: owner.businessId, action: "subscription.change" },
    });
    expect(audit.beforeState).toMatchObject({ plan: "standard" });
    expect(audit.afterState).toMatchObject({ plan: code });
    expect(audit.correlationId).toBeTruthy();
  });
});

describe("safe retries", () => {
  async function shop(label: string) {
    const owner = await registerAndOnboard(app, label);
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00" });
    await setStock({
      businessId: owner.businessId,
      warehouseId: owner.warehouseId,
      productId: product.id,
      quantity: "50",
      userId: owner.userId,
    });
    const body = (quantity: number) => ({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      type: "CASH",
      items: [{ productId: product.id, quantity, unitPrice: 10 }],
    });
    return { owner, body };
  }

  it("replays the stored result instead of selling twice", async () => {
    const { owner, body } = await shop("IdemReplay");
    const key = randomUUID();
    const send = (quantity = 1) => owner.agent.post("/api/v1/sales").set("Idempotency-Key", key).send(body(quantity));
    const first = await send();
    const second = await send();
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers["idempotency-replayed"]).toBe("true");
    expect(second.body).toEqual(first.body);
    expect((await send(2)).status).toBe(422);
    expect(await prisma.sale.count({ where: { businessId: owner.businessId } })).toBe(1);
  });

  it("creates one sale when the same key arrives several times at once", async () => {
    const { owner, body } = await shop("IdemRace");
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => owner.agent.post("/api/v1/sales").set("Idempotency-Key", key).send(body(1))),
    );
    expect(results.every((r) => [201, 409].includes(r.status))).toBe(true);
    expect(await prisma.sale.count({ where: { businessId: owner.businessId } })).toBe(1);
  });

  it("lets a rejected request be corrected under the same key", async () => {
    const { owner, body } = await shop("IdemReject");
    const key = randomUUID();
    const send = (quantity: number) =>
      owner.agent.post("/api/v1/sales").set("Idempotency-Key", key).send(body(quantity));
    expect((await send(500)).status).toBe(409);
    expect((await send(5)).status).toBe(201);
  });
});

describe("password reset and sessions", () => {
  it("changes the password once, signs every device out, and never reveals whether an account exists", async () => {
    const owner = await registerAndOnboard(app, "PwReset");
    // No email provider here: the same plain answer for any address, not a false "sent".
    for (const email of [owner.email, "nobody@daljir.test"]) {
      const res = await request(app).post("/api/v1/auth/password/forgot").send({ email });
      expect([res.status, res.body.error?.code]).toEqual([503, "EMAIL_NOT_CONFIGURED"]);
    }
    const token = randomUUID();
    await prisma.passwordResetToken.create({
      data: { userId: owner.userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60_000) },
    });
    const reset = () => request(app).post("/api/v1/auth/password/reset").send({ token, password: "BrandNewHorse-2" });
    expect((await reset()).status).toBe(200);
    expect((await reset()).status).toBe(400);
    expect((await owner.agent.get("/api/v1/auth/me")).status).toBe(401);
    expect((await request(app).post("/api/v1/auth/login").send({ email: owner.email, password })).status).toBe(401);
    expect(
      (await request(app).post("/api/v1/auth/login").send({ email: owner.email, password: "BrandNewHorse-2" })).status,
    ).toBe(200);
  });

  it("lists own sessions and revokes one, but not somebody else's", async () => {
    const owner = await registerAndOnboard(app, "OwnSessions");
    const phone = request.agent(app);
    await phone.post("/api/v1/auth/login").send({ email: owner.email, password });
    const sessions = (await owner.agent.get("/api/v1/auth/sessions")).body.data as Array<{
      id: string;
      current: boolean;
    }>;
    expect(sessions).toHaveLength(2);
    const other = sessions.find((session) => !session.current)!;
    const stranger = await registerAndOnboard(app, "SessionStranger");
    expect((await stranger.agent.delete(`/api/v1/auth/sessions/${other.id}`)).status).toBe(404);
    expect((await owner.agent.delete(`/api/v1/auth/sessions/${other.id}`)).status).toBe(200);
    expect((await phone.get("/api/v1/auth/me")).status).toBe(401);
  });
});

describe("contract", () => {
  it("uses one envelope and one correlation id across response, error and pagination", async () => {
    const owner = await registerAndOnboard(app, "Contract");
    const ok = await owner.agent.get("/api/v1/products?limit=5").set("X-Correlation-Id", "trace-12345678");
    expect(ok.headers["x-correlation-id"]).toBe("trace-12345678");
    expect(ok.body).toEqual({ success: true, data: [], meta: { page: 1, limit: 5, total: 0 } });
    const missing = await owner.agent.get("/api/v1/products/not-a-uuid");
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
    const forged = await request(app).get("/health").set("X-Correlation-Id", "bad id\u0009{}");
    expect(forged.headers["x-correlation-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("records who changed the business profile, from what, to what", async () => {
    const owner = await registerAndOnboard(app, "AuditState");
    await owner.agent.patch("/api/v1/businesses/current").send({ taxNumber: "TX-1" });
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { businessId: owner.businessId, action: "business.update" },
    });
    expect(log.beforeState).toEqual({ taxNumber: null });
    expect(log.afterState).toEqual({ taxNumber: "TX-1" });
  });

  it("applies a role in one business only", async () => {
    const owner = await registerAndOnboard(app, "RoleScope");
    const cashier = await addMemberWithRole(app, owner.businessId, "cashier", "RoleScopeCashier");
    const own = await cashier.agent.post("/api/v1/businesses").send(newBusiness("Cashier Own Shop", "RETAIL"));
    expect(own.body.data.session.currentMembership.roleSlug).toBe("owner");
    expect((await cashier.agent.get("/api/v1/reports/dashboard")).status).toBe(200);
    await cashier.agent.post("/api/v1/auth/switch-business").send({ businessId: owner.businessId });
    expect((await cashier.agent.get("/api/v1/reports/dashboard")).status).toBe(403);
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
