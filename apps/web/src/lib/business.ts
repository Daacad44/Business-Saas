import { api } from "./api";
import { setBusinessCurrency } from "./format";

export type CurrentBusiness = {
  id: string;
  name: string;
  type: string;
  currency: string;
  timezone: string;
  settings: {
    lowStockAlerts: boolean;
    quietHoursStart: string | null;
    quietHoursEnd: string | null;
  } | null;
};

/** The one loader behind the shared `["business"]` cache key. */
export async function getCurrentBusiness(): Promise<CurrentBusiness> {
  const business = await api<CurrentBusiness>("/businesses/current");
  setBusinessCurrency(business.currency);
  return business;
}
