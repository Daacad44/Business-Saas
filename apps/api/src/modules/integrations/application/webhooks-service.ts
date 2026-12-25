import { assertPublicUrl, encryptSecret, randomToken, UnsafeUrlError } from "@daljir/database";
import type { CreateWebhookEndpointInput, UpdateWebhookEndpointInput } from "@daljir/validation";
import type { Prisma } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { badRequest, conflict, notFound } from "../../../lib/errors.js";
import { allowPrivateWebhooks, integrationKey } from "../../../lib/integrations.js";
import { prisma } from "../../../lib/prisma.js";
import type { IntegrationActor } from "./accounts-service.js";

const MAX_ENDPOINTS = 10;

async function checkUrl(url: string) {
  try {
    await assertPublicUrl(url, { allowPrivate: allowPrivateWebhooks });
  } catch (error) {
    if (error instanceof UnsafeUrlError) throw badRequest(error.message);
    throw error;
  }
}

export function listEndpoints(actor: IntegrationActor) {
  return prisma.webhookEndpoint.findMany({ where: { businessId: actor.businessId }, orderBy: { createdAt: "asc" } });
}

async function getEndpoint(actor: IntegrationActor, id: string) {
  const endpoint = await prisma.webhookEndpoint.findFirst({ where: { id, businessId: actor.businessId } });
  if (!endpoint) throw notFound("Webhook endpoint not found");
  return endpoint;
}

/** Creates an endpoint. The signing secret is returned once, here. */
export async function createEndpoint(actor: IntegrationActor, input: CreateWebhookEndpointInput) {
  const key = integrationKey();
  await checkUrl(input.url);
  const count = await prisma.webhookEndpoint.count({ where: { businessId: actor.businessId } });
  if (count >= MAX_ENDPOINTS) throw conflict(`A business can have at most ${MAX_ENDPOINTS} webhook endpoints`);
  const secret = `whsec_${randomToken(24)}`;
  const endpoint = await prisma.webhookEndpoint.create({
    data: {
      businessId: actor.businessId,
      url: input.url,
      description: input.description,
      events: [...new Set(input.events)],
      secretCiphertext: encryptSecret(key, secret),
      createdById: actor.userId,
    },
  });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "webhook.create",
    entityType: "WebhookEndpoint",
    entityId: endpoint.id,
    metadata: { url: endpoint.url, events: endpoint.events },
    ipAddress: actor.ipAddress,
  });
  return { endpoint, secret };
}

export async function updateEndpoint(actor: IntegrationActor, id: string, input: UpdateWebhookEndpointInput) {
  const endpoint = await getEndpoint(actor, id);
  if (input.url) await checkUrl(input.url);
  const reenabled = input.status === "ACTIVE" && endpoint.status !== "ACTIVE";
  const updated = await prisma.webhookEndpoint.update({
    where: { id: endpoint.id },
    data: {
      url: input.url,
      description: input.description,
      events: input.events ? [...new Set(input.events)] : undefined,
      status: input.status,
      ...(reenabled ? { failureCount: 0, disabledReason: null } : {}),
      ...(input.status === "DISABLED" ? { disabledReason: "Switched off by a person" } : {}),
    },
  });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "webhook.update",
    entityType: "WebhookEndpoint",
    entityId: endpoint.id,
    metadata: { changed: Object.keys(input) },
    before: { url: endpoint.url, events: endpoint.events, status: endpoint.status },
    after: { url: updated.url, events: updated.events, status: updated.status },
    ipAddress: actor.ipAddress,
  });
  return updated;
}

/** A new signing secret, returned once; the old one stops working at once. */
export async function rotateSecret(actor: IntegrationActor, id: string) {
  const endpoint = await getEndpoint(actor, id);
  const secret = `whsec_${randomToken(24)}`;
  const updated = await prisma.webhookEndpoint.update({
    where: { id: endpoint.id },
    data: { secretCiphertext: encryptSecret(integrationKey(), secret) },
  });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "webhook.rotate_secret",
    entityType: "WebhookEndpoint",
    entityId: endpoint.id,
    ipAddress: actor.ipAddress,
  });
  return { endpoint: updated, secret };
}

export async function deleteEndpoint(actor: IntegrationActor, id: string) {
  const endpoint = await getEndpoint(actor, id);
  await prisma.webhookEndpoint.delete({ where: { id: endpoint.id } });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "webhook.delete",
    entityType: "WebhookEndpoint",
    entityId: endpoint.id,
    metadata: { url: endpoint.url },
    ipAddress: actor.ipAddress,
  });
}

/** Queues a "ping" so the receiver can check its signature code. */
export async function sendTestEvent(actor: IntegrationActor, id: string) {
  const endpoint = await getEndpoint(actor, id);
  if (endpoint.status !== "ACTIVE") throw conflict("Turn the endpoint on first");
  const event = await prisma.integrationEvent.create({
    data: {
      businessId: actor.businessId,
      type: "webhook.test",
      payload: { message: "Test event from Daljir One", endpointId: endpoint.id },
      dispatchedAt: new Date(),
    },
  });
  return prisma.webhookDelivery.create({
    data: { businessId: actor.businessId, endpointId: endpoint.id, eventId: event.id, eventType: event.type },
    include: { endpoint: { select: { url: true } } },
  });
}

export const deliveryInclude = { endpoint: { select: { url: true } } } satisfies Prisma.WebhookDeliveryInclude;
export type DeliveryRow = Prisma.WebhookDeliveryGetPayload<{ include: typeof deliveryInclude }>;

export async function listDeliveries(
  actor: IntegrationActor,
  query: { endpointId?: string; status?: DeliveryRow["status"]; page: number; pageSize: number },
) {
  const where: Prisma.WebhookDeliveryWhereInput = {
    businessId: actor.businessId,
    ...(query.endpointId ? { endpointId: query.endpointId } : {}),
    ...(query.status ? { status: query.status } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.webhookDelivery.findMany({
      where,
      include: deliveryInclude,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.webhookDelivery.count({ where }),
  ]);
  return { rows, total };
}

/** Sends a failed or given-up delivery again, from the first attempt. */
export async function redeliver(actor: IntegrationActor, id: string) {
  const delivery = await prisma.webhookDelivery.findFirst({
    where: { id, businessId: actor.businessId },
    include: { endpoint: true },
  });
  if (!delivery) throw notFound("Delivery not found");
  if (delivery.status === "PENDING") throw conflict("This delivery is already waiting to be sent");
  if (delivery.endpoint.status !== "ACTIVE") throw conflict("Turn the endpoint on first");
  const updated = await prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), lastError: null },
    include: deliveryInclude,
  });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "webhook.redeliver",
    entityType: "WebhookDelivery",
    entityId: delivery.id,
    metadata: { eventType: delivery.eventType },
    ipAddress: actor.ipAddress,
  });
  return updated;
}
