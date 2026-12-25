import type { Prisma } from "@prisma/client";

/** Events a business can subscribe a webhook endpoint to. */
export const WEBHOOK_EVENT_TYPES = [
  "sale.completed",
  "sale.returned",
  "payment.received",
  "payment_request.succeeded",
  "payment_request.failed",
  "customer.created",
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

/**
 * Records an event in the outbox, in the same transaction as the change it
 * describes, so an event exists if and only if the change was committed.
 * The worker delivers it to subscribed webhook endpoints.
 */
export async function emitEvent(
  tx: Prisma.TransactionClient,
  businessId: string,
  type: WebhookEventType,
  payload: Prisma.InputJsonValue,
) {
  await tx.integrationEvent.create({ data: { businessId, type, payload } });
}
