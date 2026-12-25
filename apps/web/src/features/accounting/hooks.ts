import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as accountingApi from "./api";

const root = ["accounting"] as const;
export const accountingKeys = {
  accounts: [...root, "accounts"] as const,
  ledger: (id: string, range: accountingApi.Range) => [...root, "ledger", id, range] as const,
  paymentAccounts: [...root, "payment-accounts"] as const,
  periods: [...root, "periods"] as const,
  journals: (query: accountingApi.JournalQuery) => [...root, "journals", query] as const,
  journal: (id: string) => [...root, "journal", id] as const,
  health: [...root, "health"] as const,
  report: (name: string, params: unknown) => [...root, "report", name, params] as const,
};

export const useAccounts = (enabled = true) =>
  useQuery({ queryKey: accountingKeys.accounts, queryFn: accountingApi.listAccounts, enabled });
export const useAccountLedger = (id: string, range: accountingApi.Range) =>
  useQuery({
    queryKey: accountingKeys.ledger(id, range),
    queryFn: () => accountingApi.accountLedger(id, range),
    enabled: Boolean(id),
  });
export const usePaymentAccounts = () =>
  useQuery({ queryKey: accountingKeys.paymentAccounts, queryFn: accountingApi.listPaymentAccounts });
export const usePeriods = () => useQuery({ queryKey: accountingKeys.periods, queryFn: accountingApi.listPeriods });
export const useJournals = (query: accountingApi.JournalQuery) =>
  useQuery({
    queryKey: accountingKeys.journals(query),
    queryFn: () => accountingApi.listJournals(query),
    placeholderData: (previous) => previous,
  });
export const useJournal = (id: string) =>
  useQuery({ queryKey: accountingKeys.journal(id), queryFn: () => accountingApi.getJournal(id), enabled: Boolean(id) });
export const useLedgerHealth = () => useQuery({ queryKey: accountingKeys.health, queryFn: accountingApi.ledgerHealth });

export const useTrialBalance = (asOf?: string) =>
  useQuery({ queryKey: accountingKeys.report("tb", asOf), queryFn: () => accountingApi.trialBalance(asOf) });
export const useProfitAndLoss = (range: accountingApi.Range) =>
  useQuery({ queryKey: accountingKeys.report("pnl", range), queryFn: () => accountingApi.profitAndLoss(range) });
export const useBalanceSheet = (asOf?: string) =>
  useQuery({ queryKey: accountingKeys.report("bs", asOf), queryFn: () => accountingApi.balanceSheet(asOf) });
export const useCashFlow = (range: accountingApi.Range) =>
  useQuery({ queryKey: accountingKeys.report("cf", range), queryFn: () => accountingApi.cashFlow(range) });

/** Any change to the books can move every figure, so refresh them all. */
function useAccountingMutation<TArgs, TResult>(fn: (args: TArgs) => Promise<TResult>) {
  const client = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => client.invalidateQueries({ queryKey: root }) });
}

export const useCreateAccount = () => useAccountingMutation(accountingApi.createAccount);
export const useUpdateAccount = () =>
  useAccountingMutation(({ id, ...body }: { id: string } & Parameters<typeof accountingApi.updateAccount>[1]) =>
    accountingApi.updateAccount(id, body),
  );
export const useCreatePaymentAccount = () => useAccountingMutation(accountingApi.createPaymentAccount);
export const useUpdatePaymentAccount = () =>
  useAccountingMutation(({ id, ...body }: { id: string } & Parameters<typeof accountingApi.updatePaymentAccount>[1]) =>
    accountingApi.updatePaymentAccount(id, body),
  );
export const useClosePeriod = () => useAccountingMutation(accountingApi.closePeriod);
export const useReopenPeriod = () => useAccountingMutation(accountingApi.reopenPeriod);
export const useCreateJournal = () => useAccountingMutation(accountingApi.createJournal);
export const useUpdateJournal = () =>
  useAccountingMutation(({ id, ...body }: { id: string } & accountingApi.JournalDraft) =>
    accountingApi.updateJournal(id, body),
  );
export const useDeleteJournal = () => useAccountingMutation(accountingApi.deleteJournal);
export const usePostJournal = () => useAccountingMutation(accountingApi.postJournal);
export const useReverseJournal = () =>
  useAccountingMutation(({ id, memo }: { id: string; memo?: string }) => accountingApi.reverseJournal(id, { memo }));
export const useSyncLedger = () => useAccountingMutation(accountingApi.syncLedger);
