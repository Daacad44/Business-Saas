import type { PurchaseRequestDetail, SupplierInvoiceSummary } from "@daljir/types";
import { api, apiPaginated, buildQuery } from "@/lib/api";

export type RequestLineInput = {
  productId: string;
  variantId?: string;
  quantity: number;
  estimatedUnitCost?: number;
  notes?: string;
};

export const listRequests = (params: { page: number; pageSize: number; status?: string; mine?: boolean }) =>
  apiPaginated<PurchaseRequestDetail[]>(`/purchase-requests${buildQuery(params)}`);
export const getRequest = (id: string) => api<PurchaseRequestDetail>(`/purchase-requests/${id}`);
export const createRequest = (body: {
  warehouseId: string;
  neededBy?: string;
  notes?: string;
  items: RequestLineInput[];
}) => api<PurchaseRequestDetail>("/purchase-requests", { method: "POST", body: JSON.stringify(body) });
export type RequestAction = "submit" | "approve" | "reject" | "cancel";
export const moveRequest = (id: string, action: RequestAction, note?: string) =>
  api<PurchaseRequestDetail>(`/purchase-requests/${id}/${action}`, { method: "POST", body: JSON.stringify({ note }) });
export const convertRequest = (
  id: string,
  body: { supplierId: string; expectedAt?: string; costs: Array<{ itemId: string; unitCost: number }> },
) => api<PurchaseRequestDetail>(`/purchase-requests/${id}/convert`, { method: "POST", body: JSON.stringify(body) });

export const listSupplierInvoices = (params: {
  page: number;
  pageSize: number;
  status?: string;
  supplierId?: string;
}) => apiPaginated<SupplierInvoiceSummary[]>(`/supplier-invoices${buildQuery(params)}`);
export const invoiceForPurchase = (purchaseId: string) =>
  api<SupplierInvoiceSummary | null>(`/supplier-invoices/by-purchase/${purchaseId}`);
export const recordSupplierInvoice = (body: {
  purchaseId: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate?: string;
  billedAmount: number;
  notes?: string;
}) => api<SupplierInvoiceSummary>("/supplier-invoices", { method: "POST", body: JSON.stringify(body) });
export const approveSupplierInvoice = (id: string, note?: string) =>
  api<SupplierInvoiceSummary>(`/supplier-invoices/${id}/approve`, { method: "POST", body: JSON.stringify({ note }) });
