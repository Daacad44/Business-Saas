import type { ActivityEntry, EmployeeSummary, EmploymentStatus } from "@daljir/types";
import { api, apiPaginated, buildQuery } from "@/lib/api";

const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });

export type EmployeeUpdate = {
  jobTitle?: string | null;
  department?: string | null;
  phone?: string | null;
  hireDate?: string | null;
  employmentStatus?: EmploymentStatus;
  roleId?: string;
  notes?: string | null;
};

export type ActivityQuery = {
  page: number;
  pageSize: number;
  userId?: string;
  action?: string;
  entityType?: string;
  from?: string;
  to?: string;
};

export type Option = { id: string; name: string };
export type RoleOption = Option & { slug: string };
export type WarehouseOption = Option & { branchId: string };

export const listEmployees = () => api<EmployeeSummary[]>("/employees");
export const getEmployee = (id: string) => api<EmployeeSummary>(`/employees/${id}`);
export const updateEmployee = (id: string, body: EmployeeUpdate) =>
  api<EmployeeSummary>(`/employees/${id}`, json("PATCH", body));
export const setAssignments = (id: string, body: { branchIds: string[]; warehouseIds: string[] }) =>
  api<EmployeeSummary>(`/employees/${id}/assignments`, json("PUT", body));
export const employeeActivity = (id: string, query: ActivityQuery) =>
  apiPaginated<ActivityEntry[]>(`/employees/${id}/activity${buildQuery(query)}`);
export const listActivity = (query: ActivityQuery) => apiPaginated<ActivityEntry[]>(`/activity${buildQuery(query)}`);
export const activityFilters = () => api<{ actions: string[]; entityTypes: string[] }>("/activity/filters");

export const listRoles = () => api<RoleOption[]>("/roles");
export const listBranches = () => api<Option[]>("/branches");
export const listWarehouses = () => api<WarehouseOption[]>("/warehouses");
