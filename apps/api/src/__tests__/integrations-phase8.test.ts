import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  assertPublicUrl,
  decryptSecret,
  deliverDueWebhooks,
  encryptSecret,
  fanOutEvents,
  processDuePaymentRequests,
  processPaymentRequest,
  resolveIntegrationKey,
  waafiPayAdapter,
  type FetchLike,
} from "@daljir/database";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";
import { createProduct } from "./sales-test-helpers.js";

const app = createApp();
const key = resolveIntegrationKey(undefined, "test")!;
const deps = { key, fetch: fetch as unknown as FetchLike };

/**
 * Test files share one database, and others leave undispatched events
 * behind. Fan out until the outbox is empty, as the worker does over
 * successive ticks, so this business's events are never left in the queue.
 */
async function drainEvents() {
  while ((await fanOutEvents(prisma)).events > 0);
}

type Owner = Awaited<ReturnType<typeof registerAndOnboard>>;

/** A credit sale of 30.00 to a customer, leaving a debt to collect. */
async function debtFor(owner: Owner, label: string) {
  const product = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00" });
  await prisma.product.update({ where: { id: product.id }, data: { trackStock: false } });
  const customer = await owner.agent
    .post("/api/v1/customers")
    .send({ fullName: `${label} Customer`, creditLimit: 1000 });
  const sale = await owner.agent.post("/api/v1/sales").send({
    branchId: owner.branchId,
    warehouseId: owner.warehouseId,
    type: "CREDIT",
    customerId: customer.body.data.id,
    dueDate: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    items: [{ productId: product.id, quantity: 3 }],
  });
  expect(sale.status, JSON.stringify(sale.body)).toBe(201);
  return { debtId: sale.body.data.debt.id as string, customerId: customer.body.data.id as string, product };
}

async function connectSandbox(owner: Owner) {
  const account = await owner.agent.post("/api/v1/integrations/accounts").send({ provider: "SANDBOX_PAYMENTS" });
  expect(account.status, JSON.stringify(account.body)).toBe(201);
  return account.body.data.id as string;
}

function ask(owner: Owner, debtId: string, payerPhone: string, amount?: number) {
  return owner.agent
    .post("/api/v1/payment-requests")
    .send({ debtId, method: "EVC_PLUS", payerPhone, ...(amount ? { amount } : {}) });
}

async function runDue() {
  // Due "now": move every waiting request of these tests forward in time.
  return processDuePaymentRequests(prisma, { ...deps, now: () => new Date(Date.now() + 60 * 60_000) });
}

describe("Secrets", () => {
  it("encrypts and refuses tampered ciphertext", () => {
    const sealed = encryptSecret(key, { apiKey: "abc" });
    expect(sealed).not.toContain("abc");
    expect(decryptSecret<{ apiKey: string }>(key, sealed).apiKey).toBe("abc");
    const parts = sealed.split(":");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(() => decryptSecret(key, parts.join(":"))).toThrow();
    expect(resolveIntegrationKey(undefined, "production")).toBeNull();
  });
});

describe("Integration accounts", () => {
  it("stores secrets encrypted, never returns them, and is for owners and admins", async () => {
    const owner = await registerAndOnboard(app, "P8Accounts");
    const waafi = await owner.agent.post("/api/v1/integrations/accounts").send({
      provider: "WAAFIPAY",
      config: { merchantUid: "M0912345", apiUserId: "1000123" },
      secrets: { apiKey: "API-super-secret" },
    });
    expect(waafi.status, JSON.stringify(waafi.body)).toBe(201);
    expect(JSON.stringify(waafi.body)).not.toContain("API-super-secret");
    expect(waafi.body.data).toMatchObject({ kind: "PAYMENT", secretsSet: ["apiKey"], status: "ACTIVE" });
    const stored = await prisma.integrationAccount.findUniqueOrThrow({ where: { id: waafi.body.data.id } });
    expect(stored.secretCiphertext).not.toContain("API-super-secret");

    expect(
      (await owner.agent.post("/api/v1/integrations/accounts").send({ provider: "WAAFIPAY", config: {}, secrets: {} }))
        .status,
    ).toBe(400);
    const again = await owner.agent.post("/api/v1/integrations/accounts").send({
      provider: "WAAFIPAY",
      config: { merchantUid: "M1", apiUserId: "1" },
      secrets: { apiKey: "x" },
    });
    expect(again.status).toBe(409);

    // Changing settings keeps secrets that were not re-entered.
    const edited = await owner.agent
      .patch(`/api/v1/integrations/accounts/${waafi.body.data.id}`)
      .send({ config: { merchantUid: "M0999999", apiUserId: "1000123" } });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.data.config.merchantUid).toBe("M0999999");
    expect(edited.body.data.secretsSet).toEqual(["apiKey"]);

    const manager = await createLimitedMember(app, owner, "P8AccountsManager", ["debts.read", "debts.collect"]);
    expect((await manager.agent.get("/api/v1/integrations/accounts")).status).toBe(403);
  });
});

describe("Mobile-money payment requests", () => {
  let owner: Owner;
  beforeAll(async () => {
    owner = await registerAndOnboard(app, "P8Pay");
    await connectSandbox(owner);
  });

  it("collects a debt once the customer approves, booking the payment exactly once", async () => {
    const { debtId, customerId } = await debtFor(owner, "P8Paid");
    const created = await ask(owner, debtId, "061 555 0009");
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data).toMatchObject({ status: "PENDING", amount: "30.00", payerPhone: "252615550009" });
    expect(created.body.data.reference).toMatch(/^PR-\d{6}$/);

    // A second prompt for the same debt is refused while the first is open.
    expect((await ask(owner, debtId, "0615550009")).status).toBe(409);

    // Two workers at once: only one sends it.
    const [a, b] = await Promise.all([
      processPaymentRequest(prisma, created.body.data.id, deps),
      processPaymentRequest(prisma, created.body.data.id, deps),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);

    const done = await owner.agent.get(`/api/v1/payment-requests/${created.body.data.id}`);
    expect(done.body.data).toMatchObject({
      status: "SUCCEEDED",
      providerTransactionId: `SBX-${created.body.data.reference}`,
    });
    expect(done.body.data.paymentId).toBeTruthy();

    const debt = await prisma.customerDebt.findUniqueOrThrow({ where: { id: debtId } });
    expect(debt.status).toBe("PAID");
    expect(debt.outstandingAmount.toFixed(2)).toBe("0.00");
    const payments = await prisma.payment.findMany({ where: { invoiceId: debt.invoiceId, method: "EVC_PLUS" } });
    expect(payments).toHaveLength(1);
    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect(customer.currentBalance.toFixed(2)).toBe("0.00");

    const events = await prisma.integrationEvent.findMany({
      where: { businessId: owner.businessId, type: { in: ["payment.received", "payment_request.succeeded"] } },
    });
    expect(events.map((event) => event.type).sort()).toEqual(["payment.received", "payment_request.succeeded"]);

    // Settled: nothing more can be asked.
    expect((await ask(owner, debtId, "0615550009")).status).toBe(409);
  });

  it("books nothing when the customer declines", async () => {
    const { debtId } = await debtFor(owner, "P8Declined");
    const created = await ask(owner, debtId, "0615550001", 10);
    await runDue();
    const row = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(row).toMatchObject({ status: "FAILED", providerCode: "SANDBOX_DECLINED", paymentId: null });
    const debt = await prisma.customerDebt.findUniqueOrThrow({ where: { id: debtId } });
    expect(debt.outstandingAmount.toFixed(2)).toBe("30.00");
  });

  it("retries a busy provider with growing waits, then gives up", async () => {
    const { debtId } = await debtFor(owner, "P8Busy");
    const created = await ask(owner, debtId, "0615550002", 5);
    const id = created.body.data.id as string;
    let row = await prisma.paymentRequest.findUniqueOrThrow({ where: { id } });
    const waits: number[] = [];
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const now = new Date(row.nextAttemptAt.getTime() + 1);
      await processPaymentRequest(prisma, id, { ...deps, now: () => now });
      row = await prisma.paymentRequest.findUniqueOrThrow({ where: { id } });
      if (row.status === "PENDING") waits.push(row.nextAttemptAt.getTime() - now.getTime());
    }
    expect(row.status).toBe("FAILED");
    expect(row.attempts).toBe(5);
    expect(waits).toEqual([30_000, 60_000, 120_000, 240_000]);
  });

  it("waits for a person when the provider gives no answer, then books once", async () => {
    const { debtId } = await debtFor(owner, "P8Unknown");
    const created = await ask(owner, debtId, "0615550003", 12);
    await runDue();
    const unclear = await owner.agent.get(`/api/v1/payment-requests/${created.body.data.id}`);
    expect(unclear.body.data.status).toBe("UNKNOWN");
    // Not retried automatically: the customer may have paid.
    await runDue();
    expect((await prisma.paymentRequest.findUniqueOrThrow({ where: { id: created.body.data.id } })).attempts).toBe(1);
    expect((await ask(owner, debtId, "0615550009")).status).toBe(409);

    const resolved = await owner.agent
      .post(`/api/v1/payment-requests/${created.body.data.id}/resolve`)
      .send({ outcome: "SUCCEEDED", providerTransactionId: "WAAFI-778899" });
    expect(resolved.status, JSON.stringify(resolved.body)).toBe(200);
    expect(resolved.body.data).toMatchObject({ status: "SUCCEEDED", providerTransactionId: "WAAFI-778899" });
    const again = await owner.agent
      .post(`/api/v1/payment-requests/${created.body.data.id}/resolve`)
      .send({ outcome: "SUCCEEDED", providerTransactionId: "WAAFI-778899" });
    expect(again.status).toBe(409);
    const debt = await prisma.customerDebt.findUniqueOrThrow({ where: { id: debtId } });
    expect(debt.outstandingAmount.toFixed(2)).toBe("18.00");
  });

  it("can be cancelled before it is sent, and is only for people who collect debts", async () => {
    const { debtId } = await debtFor(owner, "P8Cancel");
    const created = await ask(owner, debtId, "0615550009");
    const cancelled = await owner.agent.post(`/api/v1/payment-requests/${created.body.data.id}/cancel`).send({});
    expect(cancelled.body.data.status).toBe("CANCELLED");
    await runDue();
    expect((await prisma.paymentRequest.findUniqueOrThrow({ where: { id: created.body.data.id } })).status).toBe(
      "CANCELLED",
    );
    const viewer = await createLimitedMember(app, owner, "P8CancelViewer", ["debts.read"]);
    expect((await ask(viewer as unknown as Owner, debtId, "0615550009")).status).toBe(403);
    const other = await registerAndOnboard(app, "P8CancelOther");
    expect((await other.agent.get(`/api/v1/payment-requests/${created.body.data.id}`)).status).toBe(404);
  });
});

describe("WaafiPay adapter", () => {
  function fakeFetch(reply: { status: number; body: unknown } | Error) {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const impl: FetchLike = async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
      if (reply instanceof Error) throw reply;
      return { ok: reply.status < 400, status: reply.status, text: async () => JSON.stringify(reply.body) };
    };
    return { impl, calls };
  }
  const input = {
    reference: "PR-000001",
    amount: "12.50",
    currency: "USD",
    method: "EVC_PLUS" as const,
    payerPhone: "252615550009",
    description: "Invoice INV-1",
  };
  const config = { merchantUid: "M0912345", apiUserId: "1000123" };

  it("maps approval, decline, busy and silence", async () => {
    const approved = fakeFetch({
      status: 200,
      body: { responseCode: "2001", responseMsg: "RCS_SUCCESS", params: { state: "APPROVED", transactionId: "T1" } },
    });
    expect(await waafiPayAdapter(config, { apiKey: "k" }, approved.impl).charge(input)).toEqual({
      outcome: "SUCCEEDED",
      transactionId: "T1",
      code: "2001",
    });
    const sent = approved.calls[0]!.body as {
      serviceName: string;
      serviceParams: { merchantUid: string; payerInfo: { accountNo: string }; transactionInfo: { amount: string } };
    };
    expect(sent.serviceName).toBe("API_PURCHASE");
    expect(sent.serviceParams).toMatchObject({
      merchantUid: "M0912345",
      payerInfo: { accountNo: "252615550009" },
      transactionInfo: { amount: "12.50" },
    });

    const declined = fakeFetch({ status: 200, body: { responseCode: "5206", responseMsg: "RCS_USER_REJECTED" } });
    expect(await waafiPayAdapter(config, { apiKey: "k" }, declined.impl).charge(input)).toMatchObject({
      outcome: "FAILED",
      code: "5206",
    });
    const busy = fakeFetch({ status: 503, body: {} });
    expect((await waafiPayAdapter(config, { apiKey: "k" }, busy.impl).charge(input)).outcome).toBe("RETRY");
    const lost = fakeFetch(new TypeError("socket hang up"));
    expect((await waafiPayAdapter(config, { apiKey: "k" }, lost.impl).charge(input)).outcome).toBe("UNKNOWN");
  });
});

describe("Webhooks", () => {
  let server: Server;
  let url: string;
  const received: Array<{ headers: IncomingMessage["headers"]; body: string }> = [];
  let failNext = 0;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        received.push({ headers: req.headers, body });
        if (failNext > 0) {
          failNext -= 1;
          res.writeHead(500).end("broken");
        } else {
          res.writeHead(200).end("ok");
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hooks`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("delivers signed events, retries failures and can redeliver", async () => {
    const owner = await registerAndOnboard(app, "P8Hooks");
    const endpoint = await owner.agent
      .post("/api/v1/integrations/webhooks")
      .send({ url, events: ["customer.created", "sale.completed"] });
    expect(endpoint.status, JSON.stringify(endpoint.body)).toBe(201);
    const secret = endpoint.body.data.secret as string;
    expect(secret).toMatch(/^whsec_/);
    expect((await owner.agent.get("/api/v1/integrations/webhooks")).body.data[0].secret).toBeUndefined();

    received.length = 0;
    await owner.agent.post("/api/v1/customers").send({ fullName: "Hook Customer" });
    await drainEvents();
    await deliverDueWebhooks(prisma, { ...deps, allowPrivate: true });
    const hit = received.find((row) => row.headers["daljir-event"] === "customer.created");
    expect(hit, JSON.stringify(received)).toBeTruthy();
    const [t, v1] = String(hit!.headers["daljir-signature"]).split(",");
    const timestamp = t!.slice(2);
    expect(v1!.slice(3)).toBe(createHmac("sha256", secret).update(`${timestamp}.${hit!.body}`).digest("hex"));
    const payload = JSON.parse(hit!.body) as { type: string; data: { fullName: string }; businessId: string };
    expect(payload).toMatchObject({
      type: "customer.created",
      businessId: owner.businessId,
      data: { fullName: "Hook Customer" },
    });

    // A failing receiver is retried later, not hammered.
    failNext = 1;
    await owner.agent.post("/api/v1/customers").send({ fullName: "Hook Customer Two" });
    await drainEvents();
    await deliverDueWebhooks(prisma, { ...deps, allowPrivate: true });
    const deliveries = await owner.agent.get("/api/v1/integrations/deliveries?status=FAILED");
    expect(deliveries.body.data).toHaveLength(1);
    const failed = deliveries.body.data[0];
    expect(failed).toMatchObject({ responseStatus: 500, attempts: 1, lastError: "HTTP 500" });
    expect(Date.parse(failed.nextAttemptAt)).toBeGreaterThan(Date.now() + 20_000);

    const again = await owner.agent.post(`/api/v1/integrations/deliveries/${failed.id}/redeliver`).send({});
    expect(again.body.data.status).toBe("PENDING");
    await deliverDueWebhooks(prisma, { ...deps, allowPrivate: true });
    expect((await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: failed.id } })).status).toBe("SUCCEEDED");

    // Events from another business never reach this endpoint.
    const other = await registerAndOnboard(app, "P8HooksOther");
    received.length = 0;
    await other.agent.post("/api/v1/customers").send({ fullName: "Not Yours" });
    await drainEvents();
    await deliverDueWebhooks(prisma, { ...deps, allowPrivate: true });
    expect(received.some((row) => row.body.includes("Not Yours"))).toBe(false);
  });

  it("only calls the public internet over https in production", async () => {
    await expect(assertPublicUrl("http://example.com/hook", { allowPrivate: false })).rejects.toThrow(/https/);
    await expect(assertPublicUrl("https://127.0.0.1/hook", { allowPrivate: false })).rejects.toThrow(/public/);
    await expect(assertPublicUrl("https://169.254.169.254/latest", { allowPrivate: false })).rejects.toThrow(/public/);
    await expect(assertPublicUrl("https://[::1]/hook", { allowPrivate: false })).rejects.toThrow(/public/);
    await expect(assertPublicUrl("https://user:pw@8.8.8.8/hook", { allowPrivate: false })).rejects.toThrow(/user name/);
    await expect(assertPublicUrl("https://8.8.8.8/hook", { allowPrivate: false })).resolves.toBeInstanceOf(URL);
  });
});

describe("External API", () => {
  it("authenticates by key, enforces scopes and the creator's rights, and records use", async () => {
    const owner = await registerAndOnboard(app, "P8Ext");
    await connectSandbox(owner);
    const { debtId, product } = await debtFor(owner, "P8Ext");

    const created = await owner.agent
      .post("/api/v1/integrations/api-keys")
      .send({ name: "Shop website", scopes: ["inventory.read", "sales.read", "debts.collect", "debts.read"] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const apiKey = created.body.data.key as string;
    expect(apiKey).toMatch(/^dj_[A-Za-z0-9]{8}_/);
    const listed = await owner.agent.get("/api/v1/integrations/api-keys");
    expect(listed.body.data[0].key).toBeUndefined();
    const stored = await prisma.apiKey.findUniqueOrThrow({ where: { id: created.body.data.id } });
    // The secret is everything after "dj_<8-char prefix>_"; it may itself contain "_".
    const secret = apiKey.slice("dj_".length + 8 + 1);
    expect(secret.length).toBeGreaterThanOrEqual(20);
    expect(stored.keyHash).not.toContain(secret);

    const api = request(app);
    const auth = { Authorization: `Bearer ${apiKey}` };
    expect((await api.get("/api/ext/v1/me")).status).toBe(401);
    expect((await api.get("/api/ext/v1/me").set({ Authorization: `${apiKey}x` })).status).toBe(401);
    const me = await api.get("/api/ext/v1/me").set(auth);
    expect(me.body.data).toMatchObject({ businessId: owner.businessId, key: { name: "Shop website" } });

    const products = await api.get("/api/ext/v1/products").set(auth);
    expect(products.status).toBe(200);
    expect(products.body.data.map((row: { id: string }) => row.id)).toContain(product.id);
    expect(products.body.meta.total).toBeGreaterThan(0);
    const sales = await api.get("/api/ext/v1/sales").set(auth);
    expect(sales.body.data[0]).toMatchObject({ type: "CREDIT", total: "30.00" });
    // Not in its scopes.
    expect((await api.get("/api/ext/v1/customers").set(auth)).status).toBe(403);

    const asked = await api
      .post("/api/ext/v1/payment-requests")
      .set(auth)
      .send({ debtId, method: "ZAAD", payerPhone: "+252 63 555 0009" });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(asked.body.data.payerPhone).toBe("2526****0009");
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { businessId: owner.businessId, action: "payment_request.create" },
    });
    expect(audit.metadata).toMatchObject({ via: "api_key", apiKeyId: created.body.data.id });

    const used = await prisma.apiKey.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(used.requestCount).toBeGreaterThanOrEqual(5);
    expect(used.lastUsedAt).not.toBeNull();

    // A key cannot carry what its creator lacks.
    const manager = await createLimitedMember(app, owner, "P8ExtManager", ["integrations.manage", "sales.read"]);
    const tooMuch = await manager.agent
      .post("/api/v1/integrations/api-keys")
      .send({ name: "Too much", scopes: ["customers.create"] });
    expect(tooMuch.status).toBe(403);

    // Revoked keys stop at once.
    await owner.agent.post(`/api/v1/integrations/api-keys/${created.body.data.id}/revoke`).send({});
    expect((await api.get("/api/ext/v1/me").set(auth)).status).toBe(401);
  });
});

describe("WhatsApp delivery receipts", () => {
  it("verifies the subscription and signed receipts, for this business only", async () => {
    const owner = await registerAndOnboard(app, "P8Wa");
    const other = await registerAndOnboard(app, "P8WaOther");
    const account = await owner.agent.post("/api/v1/integrations/accounts").send({
      provider: "WHATSAPP_CLOUD",
      config: { phoneNumberId: "1098765" },
      secrets: { accessToken: "EAAG-token", appSecret: "app-secret", verifyToken: "verify-me" },
    });
    expect(account.status, JSON.stringify(account.body)).toBe(201);
    const path = new URL(account.body.data.callbackUrl as string).pathname;

    const challenge = await request(app).get(
      `${path}?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`,
    );
    expect(challenge.status).toBe(200);
    expect(challenge.text).toBe("12345");
    expect((await request(app).get(`${path}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`)).status).toBe(
      401,
    );

    const mine = await prisma.whatsAppMessage.create({
      data: {
        businessId: owner.businessId,
        toPhone: "252615550009",
        content: "Hi",
        status: "SENT",
        providerMessageId: "wamid.ABC",
      },
    });
    const theirs = await prisma.whatsAppMessage.create({
      data: {
        businessId: other.businessId,
        toPhone: "252615550009",
        content: "Hi",
        status: "SENT",
        providerMessageId: "wamid.ABC",
      },
    });
    const body = JSON.stringify({
      entry: [{ changes: [{ value: { statuses: [{ id: "wamid.ABC", status: "delivered" }] } }] }],
    });
    const unsigned = await request(app).post(path).set("content-type", "application/json").send(body);
    expect(unsigned.status).toBe(401);
    const forged = await request(app)
      .post(path)
      .set("content-type", "application/json")
      .set("x-hub-signature-256", `sha256=${createHmac("sha256", "wrong").update(body).digest("hex")}`)
      .send(body);
    expect(forged.status).toBe(401);
    const signed = await request(app)
      .post(path)
      .set("content-type", "application/json")
      .set("x-hub-signature-256", `sha256=${createHmac("sha256", "app-secret").update(body).digest("hex")}`)
      .send(body);
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    expect(signed.body.data.updated).toBe(1);
    expect((await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: mine.id } })).status).toBe("DELIVERED");
    expect((await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: theirs.id } })).status).toBe("SENT");
  });
});

describe("Till heartbeat", () => {
  it("records when a till last synced and how many sales it holds", async () => {
    const owner = await registerAndOnboard(app, "P8Till");
    const terminal = await owner.agent
      .post("/api/v1/pos/terminals")
      .send({ name: "Till 1", code: "T1", branchId: owner.branchId, warehouseId: owner.warehouseId });
    const beat = await owner.agent.post("/api/v1/pos/heartbeat").send({ terminalId: terminal.body.data.id, queued: 3 });
    expect(beat.status).toBe(200);
    const tills = await owner.agent.get("/api/v1/pos/terminals");
    expect(tills.body.data[0]).toMatchObject({ lastSyncQueued: 3 });
    expect(tills.body.data[0].lastSyncAt).not.toBeNull();
    const other = await registerAndOnboard(app, "P8TillOther");
    expect(
      (await other.agent.post("/api/v1/pos/heartbeat").send({ terminalId: terminal.body.data.id, queued: 0 })).status,
    ).toBe(404);
  });
});
