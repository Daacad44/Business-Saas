import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { registerAndOnboard } from "./customers-test-helpers.js";

const app = createApp();
const run = Date.now().toString(36);

const business = (name: string) => ({
  name,
  type: "SUPERMARKET",
  currency: "USD",
  branch: { name: "Main", code: "MAIN" },
  warehouse: { name: "Main", code: "WH1" },
});

describe("Unique business names (ADR-0015)", () => {
  it("refuses a second business with the same name, whatever its case or spacing", async () => {
    const first = await registerAndOnboard(app, "NameFirst");
    const second = await registerAndOnboard(app, "NameSecond");
    const name = `Botan Supermarket ${run}`;

    expect((await first.agent.post("/api/v1/businesses").send(business(name))).status).toBe(201);
    for (const copy of [name, `  botan   SUPERMARKET ${run} `]) {
      const res = await second.agent.post("/api/v1/businesses").send(business(copy));
      expect([res.status, res.body.error?.code]).toEqual([409, "BUSINESS_NAME_TAKEN"]);
    }
    // The same person cannot make a second one with that name either.
    expect((await first.agent.post("/api/v1/businesses").send(business(name))).body.error?.code).toBe(
      "BUSINESS_NAME_TAKEN",
    );
    expect(await prisma.business.count({ where: { nameKey: `botan supermarket ${run}` } })).toBe(1);

    const free = await second.agent.get(
      `/api/v1/businesses/name-available?name=${encodeURIComponent(`Botan Market ${run}`)}`,
    );
    const taken = await second.agent.get(
      `/api/v1/businesses/name-available?name=${encodeURIComponent(name.toUpperCase())}`,
    );
    expect([free.body.data.available, taken.body.data.available]).toEqual([true, false]);
  });

  it("refuses a rename to another business's name, but lets a business change the case of its own", async () => {
    const owner = await registerAndOnboard(app, "NameRename");
    const other = await registerAndOnboard(app, "NameOther");
    const theirs = (await prisma.business.findUniqueOrThrow({ where: { id: other.businessId } })).name;
    const mine = (await prisma.business.findUniqueOrThrow({ where: { id: owner.businessId } })).name;

    const clash = await owner.agent.patch("/api/v1/businesses/current").send({ name: theirs.toLowerCase() });
    expect([clash.status, clash.body.error?.code]).toEqual([409, "BUSINESS_NAME_TAKEN"]);
    expect((await owner.agent.patch("/api/v1/businesses/current").send({ name: mine.toUpperCase() })).status).toBe(200);
  });

  it("needs a signed-in person to check a name", async () => {
    const { default: request } = await import("supertest");
    expect((await request(app).get("/api/v1/businesses/name-available?name=Shop")).status).toBe(401);
  });
});
