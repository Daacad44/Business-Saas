import type { SalesOrderDetail } from "@daljir/types";
import { api, apiPaginated, buildQuery } from "@/lib/api";
import type { Tender } from "@/features/pos/api";

export type SalesOrderLineInput = { productId: string; variantId?: string; quantity: number; discountAmount: number };

export type CreateSalesOrderBody = {
  branchId: string;
  warehouseId: string;
  customerId?: string;
  items: SalesOrderLineInput[];
  discountAmount: number;
  validUntil?: string;
  notes?: string;
};

export const listSalesOrders = (params: { page: number; pageSize: number; status?: string; search?: string }) =>
  apiPaginated<SalesOrderDetail[]>(`/sales-orders${buildQuery(params)}`);
export const getSalesOrder = (id: string) => api<SalesOrderDetail>(`/sales-orders/${id}`);
export const createSalesOrder = (body: CreateSalesOrderBody) =>
  api<SalesOrderDetail>("/sales-orders", { method: "POST", body: JSON.stringify(body) });
export const confirmSalesOrder = (id: string) =>
  api<SalesOrderDetail>(`/sales-orders/${id}/confirm`, { method: "POST", body: "{}" });
export const cancelSalesOrder = (id: string, reason: string) =>
  api<SalesOrderDetail>(`/sales-orders/${id}/cancel`, { method: "POST", body: JSON.stringify({ reason }) });
export const fulfilSalesOrder = (id: string, body: { tenders: Tender[]; dueDate?: string; notes?: string }) =>
  api<SalesOrderDetail & { saleId: string }>(`/sales-orders/${id}/fulfil`, {
    method: "POST",
    body: JSON.stringify(body),
  });
