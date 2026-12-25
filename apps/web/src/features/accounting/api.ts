import type {
  AccountingPeriodSummary,
  BalanceSheet,
  CashFlow,
  GeneralLedger,
  JournalEntryDetail,
  LedgerAccountSummary,
  LedgerAccountType,
  LedgerHealth,
  PaymentAccountSummary,
  PaymentAccountType,
  PaymentMethod,
  ProfitAndLoss,
  TrialBalance,
} from "@daljir/types";
import { api, apiPaginated, buildQuery } from "@/lib/api";

const json = (method: string, body?: unknown) => ({ method, body: JSON.stringify(body ?? {}) });

export type Range = { from?: string; to?: string };

export const listAccounts = () => api<LedgerAccountSummary[]>("/accounting/accounts");
export const createAccount = (body: {
  code: string;
  name: string;
  type: LedgerAccountType;
  parentId?: string;
  description?: string;
}) => api<LedgerAccountSummary>("/accounting/accounts", json("POST", body));
export const updateAccount = (
  id: string,
  body: { code?: string; name?: string; description?: string | null; status?: "ACTIVE" | "ARCHIVED" },
) => api<LedgerAccountSummary>(`/accounting/accounts/${id}`, json("PATCH", body));
export const accountLedger = (id: string, range: Range) =>
  api<GeneralLedger>(`/accounting/accounts/${id}/ledger${buildQuery(range)}`);

export const listPaymentAccounts = () => api<PaymentAccountSummary[]>("/accounting/payment-accounts");
export const createPaymentAccount = (body: { name: string; type: PaymentAccountType; methods: PaymentMethod[] }) =>
  api<PaymentAccountSummary>("/accounting/payment-accounts", json("POST", body));
export const updatePaymentAccount = (
  id: string,
  body: { name?: string; methods?: PaymentMethod[]; status?: "ACTIVE" | "ARCHIVED" },
) => api<PaymentAccountSummary>(`/accounting/payment-accounts/${id}`, json("PATCH", body));

export const listPeriods = () => api<AccountingPeriodSummary[]>("/accounting/periods");
export const closePeriod = (id: string) =>
  api<AccountingPeriodSummary>(`/accounting/periods/${id}/close`, json("POST"));
export const reopenPeriod = (id: string) =>
  api<AccountingPeriodSummary>(`/accounting/periods/${id}/reopen`, json("POST"));

export type JournalQuery = {
  page: number;
  pageSize: number;
  status?: string;
  source?: string;
  search?: string;
  from?: string;
  to?: string;
};
export type JournalDraft = {
  entryDate: string;
  memo?: string;
  lines: Array<{ accountId: string; debit: number; credit: number; description?: string }>;
};
export const listJournals = (query: JournalQuery) =>
  apiPaginated<JournalEntryDetail[]>(`/accounting/journals${buildQuery(query)}`);
export const getJournal = (id: string) => api<JournalEntryDetail>(`/accounting/journals/${id}`);
export const createJournal = (body: JournalDraft) =>
  api<JournalEntryDetail>("/accounting/journals", json("POST", body));
export const updateJournal = (id: string, body: JournalDraft) =>
  api<JournalEntryDetail>(`/accounting/journals/${id}`, json("PUT", body));
export const deleteJournal = (id: string) => api<{ deleted: true }>(`/accounting/journals/${id}`, { method: "DELETE" });
export const postJournal = (id: string) => api<JournalEntryDetail>(`/accounting/journals/${id}/post`, json("POST"));
export const reverseJournal = (id: string, body: { memo?: string }) =>
  api<JournalEntryDetail>(`/accounting/journals/${id}/reverse`, json("POST", body));

export const syncLedger = () =>
  api<{ posted: number; reversed: number; failed: unknown[] }>("/accounting/sync", json("POST"));
export const ledgerHealth = () => api<LedgerHealth>("/accounting/health");

export const trialBalance = (asOf?: string) =>
  api<TrialBalance>(`/accounting/reports/trial-balance${buildQuery({ asOf })}`);
export const profitAndLoss = (range: Range) =>
  api<ProfitAndLoss>(`/accounting/reports/profit-and-loss${buildQuery(range)}`);
export const balanceSheet = (asOf?: string) =>
  api<BalanceSheet>(`/accounting/reports/balance-sheet${buildQuery({ asOf })}`);
export const cashFlow = (range: Range) => api<CashFlow>(`/accounting/reports/cash-flow${buildQuery(range)}`);
