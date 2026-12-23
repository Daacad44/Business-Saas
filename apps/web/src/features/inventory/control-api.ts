import type {
  BrandSummary,
  InventoryValuationMethod,
  ProductSummary,
  ProductVariantSummary,
  ReconciliationRunSummary,
  StockCountDetail,
  StockCountListItem,
} from "@daljir/types";
import { api, apiPaginated, buildQuery } from "@/lib/api";

// Brands
export function listBrands() {
  return api<BrandSummary[]>("/catalog/brands");
}
export function createBrand(input: { name: string; description?: string }) {
  return api<BrandSummary>("/catalog/brands", { method: "POST", body: JSON.stringify(input) });
}
export function updateBrand(
  id: string,
  input: { name?: string; description?: string | null; status?: "ACTIVE" | "ARCHIVED" },
) {
  return api<BrandSummary>(`/catalog/brands/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

// Stock counts
export interface StockCountListParams {
  page: number;
  pageSize: number;
  status?: string;
  warehouseId?: string;
  [key: string]: string | number | boolean | undefined;
}
export function listStockCounts(params: StockCountListParams) {
  return apiPaginated<StockCountListItem[]>(`/inventory/counts${buildQuery(params)}`);
}
export function getStockCount(id: string) {
  return api<StockCountDetail>(`/inventory/counts/${id}`);
}
export function createStockCount(input: { warehouseId: string; categoryId?: string; notes?: string }) {
  return api<StockCountDetail>("/inventory/counts", { method: "POST", body: JSON.stringify(input) });
}
export type CountEntry = { id: string; countedQuantity?: number | null; countedSerials?: string[] };
export function recordStockCount(id: string, items: CountEntry[]) {
  return api<StockCountDetail>(`/inventory/counts/${id}/items`, { method: "PATCH", body: JSON.stringify({ items }) });
}
export function postStockCount(id: string) {
  return api<StockCountDetail>(`/inventory/counts/${id}/post`, { method: "POST", body: "{}" });
}
export function cancelStockCount(id: string) {
  return api<StockCountDetail>(`/inventory/counts/${id}/cancel`, { method: "POST", body: "{}" });
}

// Reconciliation
export function listReconciliationRuns() {
  return api<ReconciliationRunSummary[]>("/inventory/reconciliation");
}
export function runReconciliation() {
  return api<ReconciliationRunSummary>("/inventory/reconciliation", { method: "POST", body: "{}" });
}

// Settings
export type InventorySettings = { inventoryValuationMethod: InventoryValuationMethod };
export function getBusinessSettings() {
  return api<InventorySettings & Record<string, unknown>>("/businesses/current/settings");
}
export function setValuationMethod(method: InventoryValuationMethod) {
  return api<InventorySettings>("/businesses/current/settings", {
    method: "PATCH",
    body: JSON.stringify({ inventoryValuationMethod: method }),
  });
}

// Barcode lookup (POS scanning)
export type BarcodeLookup = {
  code: string;
  product: ProductSummary;
  variant: ProductVariantSummary | null;
  packUnit: { id: string; conversionFactor: string; unit: { name: string; symbol: string } } | null;
};
export function lookupBarcode(code: string) {
  return api<BarcodeLookup>(`/catalog/lookup${buildQuery({ code })}`);
}
