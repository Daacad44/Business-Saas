import type {
  ApiKeySummary,
  IntegrationAccountSummary,
  IntegrationOverview,
  IntegrationProvider,
  PaymentRequestSummary,
  WebhookDeliverySummary,
  WebhookEndpointSummary,
} from "@daljir/types";
import { api, apiPaginated, buildQuery } from "@/lib/api";

const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });

export const overview = () => api<IntegrationOverview>("/integrations/overview");

export const listAccounts = () => api<IntegrationAccountSummary[]>("/integrations/accounts");
export const createAccount = (body: {
  provider: IntegrationProvider;
  name?: string;
  config: Record<string, string>;
  secrets: Record<string, string>;
}) => api<IntegrationAccountSummary>("/integrations/accounts", json("POST", body));
export const updateAccount = (
  id: string,
  body: {
    name?: string;
    status?: "ACTIVE" | "DISABLED";
    config?: Record<string, string>;
    secrets?: Record<string, string>;
  },
) => api<IntegrationAccountSummary>(`/integrations/accounts/${id}`, json("PATCH", body));
export const deleteAccount = (id: string) =>
  api<{ deleted: true }>(`/integrations/accounts/${id}`, { method: "DELETE" });
export const testAccount = (id: string, to?: string) =>
  api<{ ok: boolean; error: string | null; account: IntegrationAccountSummary }>(
    `/integrations/accounts/${id}/test`,
    json("POST", to ? { to } : {}),
  );

export const listEndpoints = () => api<WebhookEndpointSummary[]>("/integrations/webhooks");
export const createEndpoint = (body: { url: string; description?: string; events: string[] }) =>
  api<WebhookEndpointSummary>("/integrations/webhooks", json("POST", body));
export const updateEndpoint = (
  id: string,
  body: { url?: string; description?: string | null; events?: string[]; status?: "ACTIVE" | "DISABLED" },
) => api<WebhookEndpointSummary>(`/integrations/webhooks/${id}`, json("PATCH", body));
export const deleteEndpoint = (id: string) =>
  api<{ deleted: true }>(`/integrations/webhooks/${id}`, { method: "DELETE" });
export const rotateSecret = (id: string) =>
  api<WebhookEndpointSummary>(`/integrations/webhooks/${id}/rotate-secret`, json("POST", {}));
export const testEndpoint = (id: string) =>
  api<WebhookDeliverySummary>(`/integrations/webhooks/${id}/test`, json("POST", {}));
export const listDeliveries = (query: { page: number; pageSize: number; status?: string; endpointId?: string }) =>
  apiPaginated<WebhookDeliverySummary[]>(`/integrations/deliveries${buildQuery(query)}`);
export const redeliver = (id: string) =>
  api<WebhookDeliverySummary>(`/integrations/deliveries/${id}/redeliver`, json("POST", {}));

export const listKeys = () => api<ApiKeySummary[]>("/integrations/api-keys");
export const createKey = (body: { name: string; scopes: string[]; expiresInDays?: number }) =>
  api<ApiKeySummary>("/integrations/api-keys", json("POST", body));
export const revokeKey = (id: string) => api<ApiKeySummary>(`/integrations/api-keys/${id}/revoke`, json("POST", {}));

export type PaymentRequestQuery = { page: number; pageSize: number; status?: string; debtId?: string };
export const listPaymentRequests = (query: PaymentRequestQuery) =>
  apiPaginated<PaymentRequestSummary[]>(`/payment-requests${buildQuery(query)}`);
export const createPaymentRequest = (body: { debtId: string; amount?: number; method: string; payerPhone: string }) =>
  api<PaymentRequestSummary>("/payment-requests", json("POST", body));
export const cancelPaymentRequest = (id: string) =>
  api<PaymentRequestSummary>(`/payment-requests/${id}/cancel`, json("POST", {}));
export const resolvePaymentRequest = (
  id: string,
  body: { outcome: "SUCCEEDED"; providerTransactionId: string } | { outcome: "FAILED"; reason: string },
) => api<PaymentRequestSummary>(`/payment-requests/${id}/resolve`, json("POST", body));
