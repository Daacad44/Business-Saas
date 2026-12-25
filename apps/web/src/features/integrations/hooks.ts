import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as integrationsApi from "./api";

const root = ["integrations"] as const;

export const useIntegrationOverview = () =>
  useQuery({ queryKey: [...root, "overview"], queryFn: integrationsApi.overview });
export const useAccounts = () => useQuery({ queryKey: [...root, "accounts"], queryFn: integrationsApi.listAccounts });
export const useEndpoints = () => useQuery({ queryKey: [...root, "webhooks"], queryFn: integrationsApi.listEndpoints });
export const useDeliveries = (query: Parameters<typeof integrationsApi.listDeliveries>[0]) =>
  useQuery({
    queryKey: [...root, "deliveries", query],
    queryFn: () => integrationsApi.listDeliveries(query),
    placeholderData: (previous) => previous,
    refetchInterval: 15_000,
  });
export const useApiKeys = () => useQuery({ queryKey: [...root, "api-keys"], queryFn: integrationsApi.listKeys });
export const usePaymentRequests = (query: integrationsApi.PaymentRequestQuery, enabled = true) =>
  useQuery({
    queryKey: ["payment-requests", query],
    queryFn: () => integrationsApi.listPaymentRequests(query),
    placeholderData: (previous) => previous,
    enabled,
    // Requests move on their own as the provider answers.
    refetchInterval: (state) =>
      state.state.data?.data.some((row) => row.status === "PENDING" || row.status === "PROCESSING") ? 5_000 : false,
  });

function useIntegrationMutation<TArgs, TResult>(fn: (args: TArgs) => Promise<TResult>, extra: string[][] = []) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([root, ...extra].map((key) => client.invalidateQueries({ queryKey: key })));
    },
  });
}

export const useCreateAccount = () => useIntegrationMutation(integrationsApi.createAccount);
export const useUpdateAccount = () =>
  useIntegrationMutation(({ id, ...body }: { id: string } & Parameters<typeof integrationsApi.updateAccount>[1]) =>
    integrationsApi.updateAccount(id, body),
  );
export const useDeleteAccount = () => useIntegrationMutation(integrationsApi.deleteAccount);
export const useTestAccount = () =>
  useIntegrationMutation(({ id, to }: { id: string; to?: string }) => integrationsApi.testAccount(id, to));
export const useCreateEndpoint = () => useIntegrationMutation(integrationsApi.createEndpoint);
export const useUpdateEndpoint = () =>
  useIntegrationMutation(({ id, ...body }: { id: string } & Parameters<typeof integrationsApi.updateEndpoint>[1]) =>
    integrationsApi.updateEndpoint(id, body),
  );
export const useDeleteEndpoint = () => useIntegrationMutation(integrationsApi.deleteEndpoint);
export const useRotateSecret = () => useIntegrationMutation(integrationsApi.rotateSecret);
export const useTestEndpoint = () => useIntegrationMutation(integrationsApi.testEndpoint);
export const useRedeliver = () => useIntegrationMutation(integrationsApi.redeliver);
export const useCreateKey = () => useIntegrationMutation(integrationsApi.createKey);
export const useRevokeKey = () => useIntegrationMutation(integrationsApi.revokeKey);

const paymentKeys = [["payment-requests"], ["debts"], ["debt"]];
export const useCreatePaymentRequest = () => useIntegrationMutation(integrationsApi.createPaymentRequest, paymentKeys);
export const useCancelPaymentRequest = () => useIntegrationMutation(integrationsApi.cancelPaymentRequest, paymentKeys);
export const useResolvePaymentRequest = () =>
  useIntegrationMutation(
    ({ id, body }: { id: string; body: Parameters<typeof integrationsApi.resolvePaymentRequest>[1] }) =>
      integrationsApi.resolvePaymentRequest(id, body),
    paymentKeys,
  );
