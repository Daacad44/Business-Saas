import { api, apiDownload, apiPaginated, buildQuery } from "@/lib/api";

export const IMPORT_ENTITIES = ["products", "openingStock", "customers", "suppliers", "categories"] as const;
export type ImportEntity = (typeof IMPORT_ENTITIES)[number];
export type ImportStatus = "VALIDATED" | "INVALID" | "IMPORTING" | "IMPORTED";

export interface ImportIssue {
  row: number;
  column: string | null;
  code: string;
  params?: Record<string, string | number>;
}

export interface ImportEntityInfo {
  entity: ImportEntity;
  allowed: boolean;
  columns: Array<{ key: string; required: boolean; kind: string }>;
}

export interface ImportJob {
  id: string;
  entity: ImportEntity;
  fileName: string;
  status: ImportStatus;
  totalRows: number;
  validRows: number;
  errorCount: number;
  warningCount: number;
  errors: ImportIssue[];
  warnings: ImportIssue[];
  result: Record<string, number> | null;
  lastError: string | null;
  createdAt: string;
  importedAt: string | null;
  expiresAt: string;
  preview?: Array<{ row: number; ok: boolean; values: Record<string, string | null> }>;
}

export const listImportEntities = () => api<ImportEntityInfo[]>("/imports/entities");

export const listImports = (page = 1) => apiPaginated<ImportJob[]>(`/imports${buildQuery({ page, limit: 10 })}`);

export const downloadTemplate = (entity: ImportEntity, format: "xlsx" | "csv", locale: string) =>
  apiDownload(`/imports/${entity}/template${buildQuery({ format, locale: locale === "so" ? "so" : "en" })}`);

/** Sends the file as it is; the server reads Excel or CSV and checks every row. */
export const previewImport = (entity: ImportEntity, file: File) =>
  api<ImportJob>(`/imports/${entity}/preview`, {
    method: "POST",
    body: file,
    headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
  });

export const commitImport = (id: string) => api<ImportJob>(`/imports/${id}/commit`, { method: "POST", body: "{}" });
