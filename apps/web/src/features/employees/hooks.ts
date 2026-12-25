import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as employeesApi from "./api";

const root = ["employees"] as const;
export const employeeKeys = {
  list: [...root, "list"] as const,
  one: (id: string) => [...root, "one", id] as const,
  activity: (id: string, query: employeesApi.ActivityQuery) => [...root, "activity", id, query] as const,
  log: (query: employeesApi.ActivityQuery) => ["activity", query] as const,
  filters: ["activity", "filters"] as const,
};

export const useEmployees = (enabled = true) =>
  useQuery({ queryKey: employeeKeys.list, queryFn: employeesApi.listEmployees, enabled });
export const useEmployee = (id: string) =>
  useQuery({ queryKey: employeeKeys.one(id), queryFn: () => employeesApi.getEmployee(id) });
export const useEmployeeActivity = (id: string, query: employeesApi.ActivityQuery) =>
  useQuery({
    queryKey: employeeKeys.activity(id, query),
    queryFn: () => employeesApi.employeeActivity(id, query),
    placeholderData: (previous) => previous,
  });
export const useActivity = (query: employeesApi.ActivityQuery) =>
  useQuery({
    queryKey: employeeKeys.log(query),
    queryFn: () => employeesApi.listActivity(query),
    placeholderData: (previous) => previous,
  });
export const useActivityFilters = () =>
  useQuery({ queryKey: employeeKeys.filters, queryFn: employeesApi.activityFilters });

export const useRoles = (enabled: boolean) =>
  useQuery({ queryKey: ["roles"], queryFn: employeesApi.listRoles, enabled });
export const useBranchOptions = () =>
  useQuery({ queryKey: ["branches", "options"], queryFn: employeesApi.listBranches });
export const useWarehouseOptions = () =>
  useQuery({ queryKey: ["warehouses", "options"], queryFn: employeesApi.listWarehouses });

function useEmployeeMutation<TArgs, TResult>(fn: (args: TArgs) => Promise<TResult>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: root }),
        client.invalidateQueries({ queryKey: ["activity"] }),
        client.invalidateQueries({ queryKey: ["users"] }),
      ]);
    },
  });
}

export const useUpdateEmployee = () =>
  useEmployeeMutation(({ id, ...body }: { id: string } & employeesApi.EmployeeUpdate) =>
    employeesApi.updateEmployee(id, body),
  );
export const useSetAssignments = () =>
  useEmployeeMutation(({ id, ...body }: { id: string; branchIds: string[]; warehouseIds: string[] }) =>
    employeesApi.setAssignments(id, body),
  );
