import { MODULE_KEYS, type ModuleKey } from "@daljir/types";

/** Which module owns a route. Routes not listed (branches, users, settings, ...) belong to the core. */
const MODULE_BY_ROUTE: Record<string, ModuleKey> = {
  "/api/v1/inventory": "inventory",
  "/api/v1/batches": "inventory",
  "/api/v1/sales": "sales",
  "/api/v1/invoices": "sales",
  "/api/v1/customers": "customers",
  "/api/v1/debts": "customers",
  "/api/v1/suppliers": "purchases",
  "/api/v1/purchase-orders": "purchases",
  "/api/v1/purchases": "purchases",
  "/api/v1/payables": "purchases",
  "/api/v1/expenses": "expenses",
  "/api/v1/expense-categories": "expenses",
  "/api/v1/reports": "reports",
  "/api/v1/automation": "automation",
  "/api/v1/notifications": "automation",
};

export function moduleForRoute(baseUrl: string): ModuleKey | undefined {
  const [, api, version, domain] = baseUrl.split("/");
  return MODULE_BY_ROUTE[`/${api}/${version}/${domain}`];
}

/** Modules the tenant switched on AND the plan includes. */
export function activeModules(enabled: string[], planFeatures: string[]): ModuleKey[] {
  return MODULE_KEYS.filter((key) => enabled.includes(key) && planFeatures.includes(key));
}
