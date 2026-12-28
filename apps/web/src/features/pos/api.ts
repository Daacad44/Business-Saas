import type {
  CashierSessionDetail,
  CashierSessionSummary,
  CustomerDebtSummary,
  InvoiceSummary,
  PaymentMethod,
  PaymentSummary,
  PosCatalog,
  PosSyncResult,
  PosTerminalSummary,
  PosTransactionSummary,
  ReceiptSummary,
  SaleItemSummary,
  SaleSummary,
} from "@daljir/types";
import { api, apiPaginated, buildQuery } from "@/lib/api";

/** Methods a till can take. Credit notes are settled in the back office. */
export const TENDER_METHODS = [
  "CASH",
  "EVC_PLUS",
  "ZAAD",
  "SAHAL",
  "BANK_TRANSFER",
  "CARD",
  "OTHER",
] as const satisfies readonly PaymentMethod[];

export type Tender = {
  method: (typeof TENDER_METHODS)[number];
  /** In `currency` when set (cash in the second currency), otherwise in the base currency. */
  amount: number;
  reference?: string;
  currency?: string;
  exchangeRate?: number;
};

export type CheckoutLine = {
  productId: string;
  variantId?: string;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
  serials?: string[];
};

export type CheckoutPayload = {
  sessionId: string;
  clientTransactionId: string;
  customerId?: string;
  items: CheckoutLine[];
  discountAmount: number;
  tenders: Tender[];
  dueDate?: string;
  notes?: string;
};

export type OfflineTransaction = CheckoutPayload & { clientCreatedAt: string };

export type CheckoutResult = SaleSummary & {
  items: SaleItemSummary[];
  invoice: InvoiceSummary | null;
  payments: PaymentSummary[];
  debt: CustomerDebtSummary | null;
  receipt: ReceiptSummary | null;
  replayed: boolean;
};

export const listTerminals = (includeArchived = false) =>
  api<PosTerminalSummary[]>(`/pos/terminals${buildQuery({ includeArchived: includeArchived || undefined })}`);
export const createTerminal = (body: { name: string; code: string; branchId: string; warehouseId: string }) =>
  api<PosTerminalSummary>("/pos/terminals", { method: "POST", body: JSON.stringify(body) });
export const updateTerminal = (id: string, body: { name?: string; status?: "ACTIVE" | "ARCHIVED" }) =>
  api<PosTerminalSummary>(`/pos/terminals/${id}`, { method: "PATCH", body: JSON.stringify(body) });

export const currentSession = () => api<CashierSessionDetail | null>("/pos/sessions/current");
export const getSession = (id: string) => api<CashierSessionDetail>(`/pos/sessions/${id}`);
export const listSessions = (params: { page: number; pageSize: number; status?: string }) =>
  apiPaginated<CashierSessionSummary[]>(`/pos/sessions${buildQuery(params)}`);
export const openSession = (body: { terminalId: string; openingFloat: number }) =>
  api<CashierSessionSummary>("/pos/sessions", { method: "POST", body: JSON.stringify(body) });
export const closeSession = (id: string, body: { countedCash: number; closingNotes?: string }) =>
  api<CashierSessionDetail>(`/pos/sessions/${id}/close`, { method: "POST", body: JSON.stringify(body) });

export const getCatalog = (terminalId: string) => api<PosCatalog>(`/pos/catalog${buildQuery({ terminalId })}`);
export const checkout = (body: CheckoutPayload) =>
  api<CheckoutResult>("/pos/checkout", { method: "POST", body: JSON.stringify(body) });
export const sync = (transactions: OfflineTransaction[]) =>
  api<PosSyncResult[]>("/pos/sync", { method: "POST", body: JSON.stringify({ transactions }) });
/** Tells the server this till is alive and how many offline sales it still holds. */
export const heartbeat = (terminalId: string, queued: number) =>
  api<{ recorded: true }>("/pos/heartbeat", { method: "POST", body: JSON.stringify({ terminalId, queued }) });

export const listTransactions = (params: { page: number; pageSize: number; status?: string }) =>
  apiPaginated<PosTransactionSummary[]>(`/pos/transactions${buildQuery(params)}`);
export const resolveTransaction = (id: string, body: { action: "ACCEPT" | "RETRY" | "REJECT"; note?: string }) =>
  api<PosTransactionSummary>(`/pos/transactions/${id}/resolve`, { method: "POST", body: JSON.stringify(body) });

export const getReceipt = (saleId: string) => api<ReceiptSummary>(`/pos/receipts/${saleId}`);
export const printReceipt = (saleId: string) =>
  api<ReceiptSummary>(`/pos/receipts/${saleId}/print`, { method: "POST" });

export const getDiscountPolicy = () => api<{ maxDiscountPercent: string | null }>("/pos/discount-policy");
export const setDiscountPolicy = (maxDiscountPercent: number | null) =>
  api<{ maxDiscountPercent: string | null }>("/pos/discount-policy", {
    method: "PUT",
    body: JSON.stringify({ maxDiscountPercent }),
  });
