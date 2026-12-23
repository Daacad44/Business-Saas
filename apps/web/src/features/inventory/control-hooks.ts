import type { InventoryValuationMethod } from "@daljir/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as controlApi from "./control-api";

export const controlKeys = {
  brands: ["inventory", "brands"] as const,
  counts: (params?: unknown) => ["inventory", "counts", params] as const,
  count: (id: string) => ["inventory", "counts", "detail", id] as const,
  reconciliation: ["inventory", "reconciliation"] as const,
  settings: ["business", "settings"] as const,
};

export function useBrands() {
  return useQuery({ queryKey: controlKeys.brands, queryFn: controlApi.listBrands });
}
export function useCreateBrand() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: controlApi.createBrand,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: controlKeys.brands }),
  });
}
export function useUpdateBrand() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Parameters<typeof controlApi.updateBrand>[1] }) =>
      controlApi.updateBrand(id, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: controlKeys.brands }),
  });
}

export function useStockCounts(params: controlApi.StockCountListParams) {
  return useQuery({ queryKey: controlKeys.counts(params), queryFn: () => controlApi.listStockCounts(params) });
}
export function useStockCount(id: string) {
  return useQuery({ queryKey: controlKeys.count(id), queryFn: () => controlApi.getStockCount(id) });
}
function useCountMutation<TArgs>(fn: (args: TArgs) => ReturnType<typeof controlApi.getStockCount>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (count) => {
      queryClient.setQueryData(controlKeys.count(count.id), count);
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
  });
}
export function useCreateStockCount() {
  return useCountMutation(controlApi.createStockCount);
}
export function useRecordStockCount() {
  return useCountMutation(({ id, items }: { id: string; items: controlApi.CountEntry[] }) =>
    controlApi.recordStockCount(id, items),
  );
}
export function usePostStockCount() {
  return useCountMutation((id: string) => controlApi.postStockCount(id));
}
export function useCancelStockCount() {
  return useCountMutation((id: string) => controlApi.cancelStockCount(id));
}

export function useReconciliationRuns() {
  return useQuery({ queryKey: controlKeys.reconciliation, queryFn: controlApi.listReconciliationRuns });
}
export function useRunReconciliation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: controlApi.runReconciliation,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: controlKeys.reconciliation }),
  });
}

export function useBusinessSettings() {
  return useQuery({ queryKey: controlKeys.settings, queryFn: controlApi.getBusinessSettings });
}
export function useSetValuationMethod() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (method: InventoryValuationMethod) => controlApi.setValuationMethod(method),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: controlKeys.settings }),
  });
}
