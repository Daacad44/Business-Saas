import type { ModuleKey } from "@daljir/types";
import { api } from "./api";
import { setBusinessCurrency } from "./format";

export type CurrentBusiness = {
  id: string;
  name: string;
  type: string;
  currency: string;
  timezone: string;
  legalName: string | null;
  taxNumber: string | null;
  address: string | null;
  country: string;
  logoUrl: string | null;
  financialYearStartMonth: number;
  settings: {
    lowStockAlerts: boolean;
    inventoryValuationMethod: "FIFO" | "WEIGHTED_AVERAGE";
    enabledModules: ModuleKey[];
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
