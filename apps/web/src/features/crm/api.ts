import type { AccountStatement, CustomerGroupSummary } from "@daljir/types";
import { api, buildQuery } from "@/lib/api";

export const listCustomerGroups = (includeArchived = false) =>
  api<CustomerGroupSummary[]>(`/customer-groups${buildQuery({ includeArchived: includeArchived || undefined })}`);
export const createCustomerGroup = (body: { name: string; description?: string }) =>
  api<CustomerGroupSummary>("/customer-groups", { method: "POST", body: JSON.stringify(body) });
export const updateCustomerGroup = (
  id: string,
  body: { name?: string; description?: string | null; status?: "ACTIVE" | "ARCHIVED" },
) => api<CustomerGroupSummary>(`/customer-groups/${id}`, { method: "PATCH", body: JSON.stringify(body) });

export type StatementParty = "customers" | "suppliers";
export const getStatement = (party: StatementParty, id: string, period: { from?: string; to?: string }) =>
  api<AccountStatement>(`/${party}/${id}/statement${buildQuery(period)}`);
