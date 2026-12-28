import type {
  ApiKeySummary,
  IntegrationAccountSummary,
  PaymentRequestSummary,
  WebhookDeliverySummary,
  WebhookEndpointSummary,
} from "@daljir/types";
import type { IntegrationAccount, WebhookEndpoint } from "@prisma/client";
import { env } from "../../../lib/env.js";
import { secretNames } from "../application/accounts-service.js";
import type { ApiKeyRow } from "../application/api-keys-service.js";
import type { PaymentRequestRow } from "../application/payment-requests-service.js";
import type { DeliveryRow } from "../application/webhooks-service.js";

const iso = (value: Date | null) => value?.toISOString() ?? null;

export function accountDto(row: IntegrationAccount): IntegrationAccountSummary {
  return {
    id: row.id,
    kind: row.kind,
    provider: row.provider,
    name: row.name,
    config: Object.fromEntries(
      Object.entries((row.config ?? {}) as Record<string, unknown>).map(([key, value]) => [key, String(value)]),
    ),
    secretsSet: secretNames(row),
    status: row.status,
    callbackUrl:
      row.provider === "WHATSAPP_CLOUD"
        ? `${env.API_ORIGIN}/api/v1/integrations/hooks/whatsapp/${row.callbackToken}`
        : null,
    lastCheckedAt: iso(row.lastCheckedAt),
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The payer's phone, shortened: 2526****5678. */
function maskPhone(phone: string) {
  return phone.length > 8 ? `${phone.slice(0, 4)}${"*".repeat(phone.length - 8)}${phone.slice(-4)}` : phone;
}

export function paymentRequestDto(row: PaymentRequestRow, showPhone = true): PaymentRequestSummary {
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    amount: row.amount.toFixed(2),
    currency: row.currency,
    method: row.method,
    payerPhone: showPhone ? row.payerPhone : maskPhone(row.payerPhone),
    provider: row.account.provider,
    purpose: row.purpose === "POS_SALE" ? "POS_SALE" : "DEBT",
    debtId: row.debtId,
    invoiceNumber: row.debt?.invoice.invoiceNumber ?? null,
    customerId: row.customerId,
    customerName: row.customer?.fullName ?? null,
    saleId: row.saleId,
    saleNumber: row.sale?.saleNumber ?? null,
    attempts: row.attempts,
    nextAttemptAt: row.nextAttemptAt.toISOString(),
    providerTransactionId: row.providerTransactionId,
    providerCode: row.providerCode,
    lastError: row.lastError,
    paymentId: row.paymentId,
    createdAt: row.createdAt.toISOString(),
    completedAt: iso(row.completedAt),
  };
}

export function endpointDto(row: WebhookEndpoint, secret?: string): WebhookEndpointSummary {
  return {
    id: row.id,
    url: row.url,
    description: row.description,
    events: row.events,
    status: row.status,
    failureCount: row.failureCount,
    disabledReason: row.disabledReason,
    createdAt: row.createdAt.toISOString(),
    ...(secret ? { secret } : {}),
  };
}

export function deliveryDto(row: DeliveryRow): WebhookDeliverySummary {
  return {
    id: row.id,
    endpointId: row.endpointId,
    endpointUrl: row.endpoint.url,
    eventId: row.eventId,
    eventType: row.eventType,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.nextAttemptAt.toISOString(),
    responseStatus: row.responseStatus,
    responseBody: row.responseBody,
    durationMs: row.durationMs,
    lastError: row.lastError,
    deliveredAt: iso(row.deliveredAt),
    createdAt: row.createdAt.toISOString(),
  };
}

export function apiKeyDto(row: ApiKeyRow, key?: string): ApiKeySummary {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes,
    lastUsedAt: iso(row.lastUsedAt),
    requestCount: row.requestCount,
    expiresAt: iso(row.expiresAt),
    revokedAt: iso(row.revokedAt),
    createdAt: row.createdAt.toISOString(),
    createdByName: row.createdBy.fullName,
    ...(key ? { key } : {}),
  };
}
