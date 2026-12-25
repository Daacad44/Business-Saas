import { createHmac } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { decryptSecret, type IntegrationKey } from "./crypto.js";
import type { FetchLike } from "./payment-adapters.js";
import { assertPublicUrl, UnsafeUrlError } from "./url-guard.js";

export const WEBHOOK_MAX_ATTEMPTS = 8;
/** After this many failures in a row an endpoint is switched off. */
export const WEBHOOK_DISABLE_AFTER = 25;
const LEASE_MS = 2 * 60_000;
const TIMEOUT_MS = 10_000;

export function webhookRetryDelayMs(attempt: number) {
  return Math.min(30_000 * 4 ** Math.max(0, attempt - 1), 12 * 60 * 60_000);
}

/** `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`, as receivers should verify it. */
export function signWebhook(secret: string, body: string, timestamp: number) {
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

export type WebhookDeps = {
  key: IntegrationKey;
  fetch: FetchLike;
  allowPrivate: boolean;
  now?: () => Date;
};

/** Turns new outbox events into one delivery per subscribed, active endpoint. */
export async function fanOutEvents(db: PrismaClient, limit = 200) {
  const events = await db.integrationEvent.findMany({
    where: { dispatchedAt: null },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  let deliveries = 0;
  for (const event of events) {
    const endpoints = await db.webhookEndpoint.findMany({
      where: { businessId: event.businessId, status: "ACTIVE", events: { has: event.type } },
      select: { id: true },
    });
    await db.$transaction(async (tx) => {
      if (endpoints.length) {
        const created = await tx.webhookDelivery.createMany({
          data: endpoints.map((endpoint) => ({
            businessId: event.businessId,
            endpointId: endpoint.id,
            eventId: event.id,
            eventType: event.type,
          })),
          skipDuplicates: true,
        });
        deliveries += created.count;
      }
      await tx.integrationEvent.update({ where: { id: event.id }, data: { dispatchedAt: new Date() } });
    });
  }
  return { events: events.length, deliveries };
}

function envelope(event: { id: string; type: string; createdAt: Date; businessId: string; payload: Prisma.JsonValue }) {
  return JSON.stringify({
    id: event.id,
    type: event.type,
    createdAt: event.createdAt.toISOString(),
    businessId: event.businessId,
    data: event.payload,
  });
}

/** Sends one delivery. Claimed with a conditional update, so two workers never send it twice at once. */
export async function deliverWebhook(db: PrismaClient, id: string, deps: WebhookDeps) {
  const now = deps.now?.() ?? new Date();
  const claimed = await db.webhookDelivery.updateMany({
    where: { id, status: { in: ["PENDING", "FAILED"] }, nextAttemptAt: { lte: now } },
    data: { attempts: { increment: 1 }, nextAttemptAt: new Date(now.getTime() + LEASE_MS) },
  });
  if (claimed.count === 0) return null;
  const delivery = await db.webhookDelivery.findUniqueOrThrow({
    where: { id },
    include: { endpoint: true, event: true },
  });
  if (delivery.endpoint.status !== "ACTIVE") {
    return db.webhookDelivery.update({
      where: { id },
      data: { status: "DEAD", lastError: "Endpoint is disabled" },
    });
  }

  const body = envelope(delivery.event);
  const timestamp = Math.floor(now.getTime() / 1000);
  const secret = decryptSecret<string>(deps.key, delivery.endpoint.secretCiphertext);
  const started = Date.now();
  let status: number | null = null;
  let responseBody: string | null = null;
  let error: string | null = null;
  try {
    await assertPublicUrl(delivery.endpoint.url, { allowPrivate: deps.allowPrivate });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await deps.fetch(delivery.endpoint.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "DaljirOne-Webhooks/1",
          "daljir-event": delivery.eventType,
          "daljir-delivery": delivery.id,
          "daljir-signature": signWebhook(secret, body, timestamp),
        },
        body,
        signal: controller.signal,
      });
      status = response.status;
      responseBody = (await response.text().catch(() => "")).slice(0, 1000);
      if (!response.ok) error = `HTTP ${response.status}`;
    } finally {
      clearTimeout(timer);
    }
  } catch (caught) {
    error =
      caught instanceof UnsafeUrlError
        ? caught.message
        : caught instanceof Error && caught.name === "AbortError"
          ? "Timed out after 10 seconds"
          : "Could not connect";
  }
  const durationMs = Date.now() - started;

  if (!error) {
    await db.webhookEndpoint.update({ where: { id: delivery.endpointId }, data: { failureCount: 0 } });
    return db.webhookDelivery.update({
      where: { id },
      data: {
        status: "SUCCEEDED",
        responseStatus: status,
        responseBody,
        durationMs,
        lastError: null,
        deliveredAt: new Date(),
      },
    });
  }

  const endpoint = await db.webhookEndpoint.update({
    where: { id: delivery.endpointId },
    data: { failureCount: { increment: 1 } },
  });
  if (endpoint.failureCount >= WEBHOOK_DISABLE_AFTER && endpoint.status === "ACTIVE") {
    await db.webhookEndpoint.update({
      where: { id: endpoint.id },
      data: {
        status: "DISABLED",
        disabledReason: `Switched off after ${endpoint.failureCount} failed deliveries in a row`,
      },
    });
  }
  const dead = delivery.attempts >= WEBHOOK_MAX_ATTEMPTS;
  return db.webhookDelivery.update({
    where: { id },
    data: {
      status: dead ? "DEAD" : "FAILED",
      responseStatus: status,
      responseBody,
      durationMs,
      lastError: error,
      nextAttemptAt: new Date(now.getTime() + webhookRetryDelayMs(delivery.attempts)),
    },
  });
}

export async function deliverDueWebhooks(db: PrismaClient, deps: WebhookDeps & { limit?: number }) {
  const now = deps.now?.() ?? new Date();
  const due = await db.webhookDelivery.findMany({
    where: { status: { in: ["PENDING", "FAILED"] }, nextAttemptAt: { lte: now } },
    select: { id: true },
    orderBy: { nextAttemptAt: "asc" },
    take: deps.limit ?? 50,
  });
  let sent = 0;
  for (const row of due) {
    if (await deliverWebhook(db, row.id, deps)) sent += 1;
  }
  return { sent };
}
