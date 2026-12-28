import type { CurrencySettings, ExchangeRateSummary } from "@daljir/types";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { SecondCurrency } from "./lib/convert";

export const getCurrency = () => api<CurrencySettings>("/currency");
export const setCurrency = (body: { secondCurrency: string | null; rate?: number; roundingStep?: number }) =>
  api<CurrencySettings>("/currency", { method: "PUT", body: JSON.stringify(body) });
export const listRates = () => api<ExchangeRateSummary[]>("/currency/rates?limit=10");

export const currencyKeys = { settings: ["currency"] as const, rates: ["currency", "rates"] as const };

export function useCurrency(enabled = true) {
  return useQuery({ queryKey: currencyKeys.settings, queryFn: getCurrency, staleTime: 60_000, enabled });
}

/** The second currency the till takes, or null. */
export function secondOf(settings: CurrencySettings | undefined): SecondCurrency | null {
  if (!settings?.secondCurrency || !settings.rate) return null;
  return { currency: settings.secondCurrency, rate: settings.rate, step: settings.roundingStep ?? "1" };
}
