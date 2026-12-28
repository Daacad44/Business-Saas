import { createHmac } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { detectLocale, samePhone } from "../modules/assistant/application/whatsapp-assistant.js";
import { createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";

/**
 * The assistant on WhatsApp (ADR-0016). WhatsApp's Graph API is never called: fetch is
 * replaced and records what would have been sent.
 */
const app = createApp();
const realFetch = globalThis.fetch;
const replies: Array<{ to: string; body: string }> = [];
const randomPhone = () => `25261${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;

beforeAll(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://graph.facebook.com/")) {
      const body = JSON.parse(String(init?.body)) as { to: string; text: { body: string } };
      replies.push({ to: body.to, body: body.text.body });
      return new Response(JSON.stringify({ messages: [{ id: `wamid.reply.${replies.length}` }] }), { status: 200 });
    }
    return realFetch(input, init);
  });
});
afterAll(() => vi.restoreAllMocks());

async function businessWithWhatsApp(label: string) {
  const owner = await registerAndOnboard(app, label);
  const account = await owner.agent.post("/api/v1/integrations/accounts").send({
    provider: "WHATSAPP_CLOUD",
    config: { phoneNumberId: "1098765" },
    secrets: { accessToken: "EAAG-token", appSecret: "app-secret", verifyToken: "verify-me" },
  });
  expect(account.status, JSON.stringify(account.body)).toBe(201);
  const path = new URL(account.body.data.callbackUrl as string).pathname;
  const phone = randomPhone();
  await prisma.user.update({ where: { id: owner.userId }, data: { phone: `+${phone}` } });
  return { owner, path, phone };
}

function incoming(path: string, from: string, text: string, id = `wamid.in.${Math.random()}`) {
  const body = JSON.stringify({
    entry: [{ changes: [{ value: { messages: [{ id, from, type: "text", text: { body: text } }] } }] }],
  });
  return request(app)
    .post(path)
    .set("content-type", "application/json")
    .set("x-hub-signature-256", `sha256=${createHmac("sha256", "app-secret").update(body).digest("hex")}`)
    .send(body);
}

async function settled(businessId: string, from: string) {
  return vi.waitFor(
    async () => {
      const row = await prisma.whatsAppInbound.findFirst({
        where: { businessId, fromPhone: from },
        orderBy: { createdAt: "desc" },
      });
      if (!row || row.status === "RECEIVED") throw new Error("not yet");
      return row;
    },
    { timeout: 8000, interval: 100 },
  );
}

describe("WhatsApp assistant", () => {
  it("matches phone numbers written in different ways, and reads Somali", () => {
    expect(samePhone("+252 61-555 7788", "252615557788")).toBe(true);
    expect(samePhone("0615557788", "252615557788")).toBe(true);
    expect(samePhone("252615557788", "252615557789")).toBe(false);
    expect(detectLocale("iibka maanta immisa?", "en")).toBe("so");
    expect(detectLocale("How were sales today?", "so")).toBe("en");
  });

  it("answers the owner in Somali, on WhatsApp, once per message even if WhatsApp resends it", async () => {
    const { owner, path, phone } = await businessWithWhatsApp("WaOwner");
    const sent = await incoming(path, phone, "Iibka maanta sidee buu ahaa?", "wamid.dup.1");
    expect(sent.status).toBe(200);
    expect(sent.body.data.messages).toBe(1);
    expect((await incoming(path, phone, "Iibka maanta sidee buu ahaa?", "wamid.dup.1")).body.data.messages).toBe(0);

    const row = await settled(owner.businessId, phone);
    expect(row.status).toBe("ANSWERED");
    expect(row.userId).toBe(owner.userId);
    expect(row.reply).toMatch(/Iibka \(maanta\)/);
    expect(replies.filter((reply) => reply.to === phone)).toHaveLength(1);

    const conversation = await prisma.aiConversation.findFirstOrThrow({
      where: { businessId: owner.businessId, userId: owner.userId, channel: "WHATSAPP" },
    });
    expect(await prisma.aiMessage.count({ where: { conversationId: conversation.id } })).toBe(2);
  });

  it("stays silent to people who are not members, such as customers", async () => {
    const { owner, path } = await businessWithWhatsApp("WaStranger");
    const stranger = randomPhone();
    await incoming(path, stranger, "Salaan, dukaanku ma furan yahay?");
    const row = await settled(owner.businessId, stranger);
    expect(row.status).toBe("IGNORED");
    expect(replies.some((reply) => reply.to === stranger)).toBe(false);
  });

  it("tells a member without the assistant permission so, and shows them nothing", async () => {
    const { owner, path } = await businessWithWhatsApp("WaCashier");
    const cashier = await createLimitedMember(app, owner, "WaCashierMember", ["sales.create"]);
    const phone = randomPhone();
    const cashierUser = await prisma.user.update({ where: { email: cashier.email.toLowerCase() }, data: { phone } });
    await incoming(path, phone, "Iibka maanta immisa?");
    const row = await settled(owner.businessId, phone);
    expect(row.status).toBe("ANSWERED");
    expect(row.reply).toMatch(/oggolaansho/);
    expect(await prisma.aiConversation.count({ where: { businessId: owner.businessId, userId: cashierUser.id } })).toBe(
      0,
    );
  });
});

describe("Morning brief settings", () => {
  it("shows a preview, needs a phone for WhatsApp, and saves the choice", async () => {
    const owner = await registerAndOnboard(app, "BriefOwner");
    await prisma.user.update({ where: { id: owner.userId }, data: { phone: null } });
    const settings = await owner.agent.get("/api/v1/assistant/morning-brief");
    expect(settings.status).toBe(200);
    expect(settings.body.data).toMatchObject({ enabled: false, channel: "EMAIL", whatsappReady: false });
    expect(settings.body.data.preview).toMatch(/Subax wanaagsan|Good morning/);

    const noPhone = await owner.agent
      .put("/api/v1/assistant/morning-brief")
      .send({ enabled: true, channel: "WHATSAPP" });
    expect(noPhone.status).toBe(400);
    const saved = await owner.agent.put("/api/v1/assistant/morning-brief").send({ enabled: true, channel: "EMAIL" });
    expect(saved.body.data).toMatchObject({ enabled: true, channel: "EMAIL" });

    const cashier = await createLimitedMember(app, owner, "BriefCashier", ["sales.create"]);
    expect((await cashier.agent.get("/api/v1/assistant/morning-brief")).status).toBe(403);
  });
});

describe("Own profile", () => {
  it("lets a person set their name and phone, and clear the phone", async () => {
    const owner = await registerAndOnboard(app, "ProfileOwner");
    const saved = await owner.agent
      .patch("/api/v1/auth/me")
      .send({ fullName: "Abdi Botan", phone: "+252 61 555 0101" });
    expect(saved.status).toBe(200);
    expect(saved.body.data.user).toMatchObject({ fullName: "Abdi Botan", phone: "+252 61 555 0101" });
    expect((await owner.agent.patch("/api/v1/auth/me").send({ phone: "abc" })).status).toBe(400);
    const cleared = await owner.agent.patch("/api/v1/auth/me").send({ phone: "" });
    expect(cleared.body.data.user.phone).toBeNull();
    expect((await request(app).patch("/api/v1/auth/me").send({ phone: "+252615550101" })).status).toBe(401);
  });
});
