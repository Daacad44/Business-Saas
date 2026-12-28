import type {
  AiConversationSummary,
  AiMessageSummary,
  AiProposalSummary,
  FindingSummary,
  ProductForecast,
  ReorderRecommendation,
  SalesInsights,
} from "@daljir/types";
import { api, apiPaginated, buildQuery } from "@/lib/api";

const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });

export const insights = (days: number) => api<SalesInsights>(`/intelligence/insights${buildQuery({ days })}`);
export const forecast = (query: {
  horizon: number;
  search?: string;
  warehouseId?: string;
  page: number;
  pageSize: number;
}) => apiPaginated<ProductForecast[]>(`/intelligence/forecast${buildQuery(query)}`);
export const reorder = (query: { warehouseId?: string; leadTimeDays: number; coverDays: number; all?: string }) =>
  api<ReorderRecommendation[]>(`/intelligence/reorder${buildQuery(query)}`);
export const createReorderOrder = (body: {
  supplierId: string;
  warehouseId: string;
  items: Array<{ productId: string; quantity: number; unitCost: number }>;
}) =>
  api<{ id: string; orderNumber: string; status: string }>("/intelligence/reorder/purchase-orders", json("POST", body));
export const findings = (query: { status?: string; kind?: string; page: number; pageSize: number }) =>
  apiPaginated<FindingSummary[]>(`/intelligence/findings${buildQuery(query)}`);
export const reviewFinding = (id: string, body: { status: "OPEN" | "DISMISSED" | "RESOLVED"; note?: string }) =>
  api<{ reviewed: true }>(`/intelligence/findings/${id}`, json("PATCH", body));
export const scanFindings = () =>
  api<{ found: number; created: number }>("/intelligence/findings/scan", json("POST", {}));

export const assistantStatus = () => api<{ engine: "claude" | "rules" }>("/assistant/status");
export const conversations = () => api<AiConversationSummary[]>("/assistant/conversations");
export const conversation = (id: string) =>
  api<{ conversation: AiConversationSummary; messages: AiMessageSummary[] }>(`/assistant/conversations/${id}`);
export const deleteConversation = (id: string) =>
  api<{ deleted: true }>(`/assistant/conversations/${id}`, { method: "DELETE" });
export const sendMessage = (conversationId: string | null, content: string, locale: string) =>
  api<{ conversation: AiConversationSummary; messages: AiMessageSummary[] }>(
    conversationId ? `/assistant/conversations/${conversationId}/messages` : "/assistant/conversations",
    json("POST", { content, locale }),
  );
export const confirmProposal = (id: string) =>
  api<AiProposalSummary>(`/assistant/proposals/${id}/confirm`, json("POST", {}));
export const rejectProposal = (id: string) =>
  api<AiProposalSummary>(`/assistant/proposals/${id}/reject`, json("POST", {}));

export type BriefChannel = "WHATSAPP" | "EMAIL";
export type MorningBriefSettings = {
  enabled: boolean;
  channel: BriefChannel;
  phone: string | null;
  email: string;
  whatsappReady: boolean;
  emailReady: boolean;
  preview: string;
};

export const getMorningBrief = () => api<MorningBriefSettings>("/assistant/morning-brief");
export const saveMorningBrief = (input: { enabled: boolean; channel: BriefChannel }) =>
  api<MorningBriefSettings>("/assistant/morning-brief", { method: "PUT", body: JSON.stringify(input) });
export const sendMorningBriefNow = () =>
  api<{ channel: BriefChannel; status: "SENT" }>("/assistant/morning-brief/send", { method: "POST", body: "{}" });
