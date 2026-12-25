import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as procurementApi from "./api";

export const procurementKeys = {
  requests: (params: unknown) => ["procurement", "requests", params] as const,
  request: (id: string) => ["procurement", "request", id] as const,
  invoices: (params: unknown) => ["procurement", "invoices", params] as const,
  invoiceForPurchase: (purchaseId: string) => ["procurement", "invoice-for", purchaseId] as const,
};

export function usePurchaseRequests(params: { page: number; pageSize: number; status?: string; mine?: boolean }) {
  return useQuery({
    queryKey: procurementKeys.requests(params),
    queryFn: () => procurementApi.listRequests(params),
    placeholderData: (previous) => previous,
  });
}

export function usePurchaseRequest(id: string) {
  return useQuery({
    queryKey: procurementKeys.request(id),
    queryFn: () => procurementApi.getRequest(id),
    enabled: Boolean(id),
  });
}

export function useSupplierInvoices(params: { page: number; pageSize: number; status?: string; supplierId?: string }) {
  return useQuery({
    queryKey: procurementKeys.invoices(params),
    queryFn: () => procurementApi.listSupplierInvoices(params),
    placeholderData: (previous) => previous,
  });
}

export function useInvoiceForPurchase(purchaseId: string) {
  return useQuery({
    queryKey: procurementKeys.invoiceForPurchase(purchaseId),
    queryFn: () => procurementApi.invoiceForPurchase(purchaseId),
    enabled: Boolean(purchaseId),
  });
}

function useInvalidate() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["procurement"] }),
      client.invalidateQueries({ queryKey: ["purchases"] }),
      client.invalidateQueries({ queryKey: ["suppliers"] }),
    ]);
}

export function useCreatePurchaseRequest() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: procurementApi.createRequest, onSuccess: invalidate });
}

export function useMovePurchaseRequest() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (args: { id: string; action: procurementApi.RequestAction; note?: string }) =>
      procurementApi.moveRequest(args.id, args.action, args.note),
    onSuccess: invalidate,
  });
}

export function useConvertPurchaseRequest() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (args: { id: string } & Parameters<typeof procurementApi.convertRequest>[1]) => {
      const { id, ...body } = args;
      return procurementApi.convertRequest(id, body);
    },
    onSuccess: invalidate,
  });
}

export function useRecordSupplierInvoice() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: procurementApi.recordSupplierInvoice, onSuccess: invalidate });
}

export function useApproveSupplierInvoice() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (args: { id: string; note?: string }) => procurementApi.approveSupplierInvoice(args.id, args.note),
    onSuccess: invalidate,
  });
}
