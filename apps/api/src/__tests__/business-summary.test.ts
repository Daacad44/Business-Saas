import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";

const app = createApp();

describe("Business profile summary", () => {
  it("counts the business's own active records and shows its plan, to any member", async () => {
    const owner = await registerAndOnboard(app, "SumOwner");
    const other = await registerAndOnboard(app, "SumOther");
    await owner.agent.post("/api/v1/customers").send({ fullName: "Hodan" });
    await owner.agent.post("/api/v1/customers").send({ fullName: "Farah" });
    await owner.agent.post("/api/v1/products").send({ name: "Rice", sku: "SUM-1", sellingPrice: 5 });
    await other.agent.post("/api/v1/customers").send({ fullName: "Someone else's" });

    const res = await owner.agent.get("/api/v1/businesses/current/summary");
    expect(res.status).toBe(200);
    expect(res.body.data.counts).toMatchObject({ customers: 2, products: 1, members: 1 });
    expect(res.body.data.counts.branches).toBeGreaterThanOrEqual(1);
    expect(res.body.data.counts.warehouses).toBeGreaterThanOrEqual(1);
    expect(res.body.data.plan?.name).toEqual(expect.any(String));

    // A member without settings rights still sees the profile; the count now includes them.
    const cashier = await createLimitedMember(app, owner, "SumCashier", ["sales.create"]);
    const seen = await cashier.agent.get("/api/v1/businesses/current/summary");
    expect(seen.status).toBe(200);
    expect(seen.body.data.counts.members).toBe(2);
  });

  it("needs a signed-in member", async () => {
    const { default: request } = await import("supertest");
    expect((await request(app).get("/api/v1/businesses/current/summary")).status).toBe(401);
  });
});
