import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as crmApi from "./api";

export const crmKeys = {
  groups: (includeArchived: boolean) => ["crm", "groups", includeArchived] as const,
  statement: (party: string, id: string, period: unknown) => ["crm", "statement", party, id, period] as const,
};

export function useCustomerGroups(includeArchived = false) {
  return useQuery({
    queryKey: crmKeys.groups(includeArchived),
    queryFn: () => crmApi.listCustomerGroups(includeArchived),
  });
}

export function useStatement(party: crmApi.StatementParty, id: string, period: { from?: string; to?: string }) {
  return useQuery({
    queryKey: crmKeys.statement(party, id, period),
    queryFn: () => crmApi.getStatement(party, id, period),
    enabled: Boolean(id),
    placeholderData: (previous) => previous,
  });
}

function useInvalidate() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["crm"] }),
      client.invalidateQueries({ queryKey: ["customers"] }),
    ]);
}

export function useCreateCustomerGroup() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: crmApi.createCustomerGroup, onSuccess: invalidate });
}

export function useUpdateCustomerGroup() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (args: { id: string } & Parameters<typeof crmApi.updateCustomerGroup>[1]) => {
      const { id, ...body } = args;
      return crmApi.updateCustomerGroup(id, body);
    },
    onSuccess: invalidate,
  });
}
