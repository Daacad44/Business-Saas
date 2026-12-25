import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as ordersApi from "./api";

export const orderKeys = {
  all: ["sales-orders"] as const,
  list: (params: unknown) => ["sales-orders", "list", params] as const,
  detail: (id: string) => ["sales-orders", "detail", id] as const,
};

export function useSalesOrders(params: { page: number; pageSize: number; status?: string; search?: string }) {
  return useQuery({
    queryKey: orderKeys.list(params),
    queryFn: () => ordersApi.listSalesOrders(params),
    placeholderData: (previous) => previous,
  });
}

export function useSalesOrder(id: string) {
  return useQuery({ queryKey: orderKeys.detail(id), queryFn: () => ordersApi.getSalesOrder(id), enabled: Boolean(id) });
}

function useInvalidate() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: orderKeys.all }),
      client.invalidateQueries({ queryKey: ["sales"] }),
    ]);
}

export function useCreateSalesOrder() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: ordersApi.createSalesOrder, onSuccess: invalidate });
}

export function useConfirmSalesOrder() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: ordersApi.confirmSalesOrder, onSuccess: invalidate });
}

export function useCancelSalesOrder() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (args: { id: string; reason: string }) => ordersApi.cancelSalesOrder(args.id, args.reason),
    onSuccess: invalidate,
  });
}

export function useFulfilSalesOrder() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (args: { id: string } & Parameters<typeof ordersApi.fulfilSalesOrder>[1]) => {
      const { id, ...body } = args;
      return ordersApi.fulfilSalesOrder(id, body);
    },
    onSuccess: invalidate,
  });
}
