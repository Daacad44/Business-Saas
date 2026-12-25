import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as posApi from "./api";

export const posKeys = {
  terminals: (includeArchived: boolean) => ["pos", "terminals", includeArchived] as const,
  current: ["pos", "session", "current"] as const,
  session: (id: string) => ["pos", "session", id] as const,
  sessions: (params: unknown) => ["pos", "sessions", params] as const,
  catalog: (terminalId: string) => ["pos", "catalog", terminalId] as const,
  transactions: (params: unknown) => ["pos", "transactions", params] as const,
  receipt: (saleId: string) => ["pos", "receipt", saleId] as const,
  discountPolicy: ["pos", "discount-policy"] as const,
};

export function useTerminals(includeArchived = false) {
  return useQuery({
    queryKey: posKeys.terminals(includeArchived),
    queryFn: () => posApi.listTerminals(includeArchived),
  });
}

export function useCurrentSession() {
  return useQuery({ queryKey: posKeys.current, queryFn: posApi.currentSession, retry: 1 });
}

export function useSessions(params: { page: number; pageSize: number; status?: string }) {
  return useQuery({
    queryKey: posKeys.sessions(params),
    queryFn: () => posApi.listSessions(params),
    placeholderData: (previous) => previous,
  });
}

export function useTransactions(params: { page: number; pageSize: number; status?: string }) {
  return useQuery({
    queryKey: posKeys.transactions(params),
    queryFn: () => posApi.listTransactions(params),
    placeholderData: (previous) => previous,
  });
}

export function useReceipt(saleId: string) {
  return useQuery({
    queryKey: posKeys.receipt(saleId),
    queryFn: () => posApi.getReceipt(saleId),
    enabled: Boolean(saleId),
  });
}

export function useDiscountPolicy() {
  return useQuery({ queryKey: posKeys.discountPolicy, queryFn: posApi.getDiscountPolicy });
}

function useInvalidatePos() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ["pos"] });
}

export function useOpenSession() {
  const invalidate = useInvalidatePos();
  return useMutation({ mutationFn: posApi.openSession, onSuccess: invalidate });
}

export function useCloseSession() {
  const invalidate = useInvalidatePos();
  return useMutation({
    mutationFn: (args: { id: string; countedCash: number; closingNotes?: string }) =>
      posApi.closeSession(args.id, { countedCash: args.countedCash, closingNotes: args.closingNotes }),
    onSuccess: invalidate,
  });
}

export function useCreateTerminal() {
  const invalidate = useInvalidatePos();
  return useMutation({ mutationFn: posApi.createTerminal, onSuccess: invalidate });
}

export function useUpdateTerminal() {
  const invalidate = useInvalidatePos();
  return useMutation({
    mutationFn: (args: { id: string; name?: string; status?: "ACTIVE" | "ARCHIVED" }) =>
      posApi.updateTerminal(args.id, { name: args.name, status: args.status }),
    onSuccess: invalidate,
  });
}

export function useResolveTransaction() {
  const invalidate = useInvalidatePos();
  return useMutation({
    mutationFn: (args: { id: string; action: "ACCEPT" | "RETRY" | "REJECT"; note?: string }) =>
      posApi.resolveTransaction(args.id, { action: args.action, note: args.note }),
    onSuccess: invalidate,
  });
}

export function useSetDiscountPolicy() {
  const invalidate = useInvalidatePos();
  return useMutation({ mutationFn: posApi.setDiscountPolicy, onSuccess: invalidate });
}
