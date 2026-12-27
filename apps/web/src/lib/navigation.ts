import type { ModuleKey, PermissionKey } from "@daljir/types";

type NavItem = {
  href: string;
  key: string;
  permission: PermissionKey;
  /** Also shown to members holding any of these instead. */
  anyOf?: readonly PermissionKey[];
  module?: ModuleKey;
};
type NavGroup = { key: string; items: readonly NavItem[] };

/**
 * The main menu (blueprint 16.3). An entry shows only when the business uses
 * its module AND the member holds its permission. This is convenience, not
 * security: the API checks both again.
 */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    key: "dashboard",
    items: [{ href: "/dashboard", key: "dashboard", permission: "reports.read", module: "reports" }],
  },
  {
    key: "pos",
    items: [
      { href: "/pos", key: "pos", permission: "sales.create", module: "pos" },
      { href: "/pos/sessions", key: "drawers", permission: "sales.create", module: "pos" },
      { href: "/pos/offline-sales", key: "offlineSales", permission: "pos.manage", module: "pos" },
    ],
  },
  {
    key: "sales",
    items: [
      { href: "/sales", key: "sales", permission: "sales.read", module: "sales" },
      { href: "/sales-orders", key: "salesOrders", permission: "sales.read", module: "sales" },
      { href: "/invoices", key: "invoices", permission: "sales.read", module: "sales" },
    ],
  },
  {
    key: "products",
    items: [
      { href: "/inventory/products", key: "products", permission: "inventory.read", module: "products" },
      { href: "/inventory/categories", key: "categories", permission: "inventory.read", module: "products" },
      { href: "/inventory/units", key: "units", permission: "inventory.read", module: "products" },
      { href: "/inventory/brands", key: "brands", permission: "inventory.read", module: "products" },
    ],
  },
  {
    key: "inventory",
    items: [
      { href: "/inventory/stock-levels", key: "stockLevels", permission: "inventory.read", module: "inventory" },
      { href: "/inventory/stock-movements", key: "stockMovements", permission: "inventory.read", module: "inventory" },
      {
        href: "/inventory/stock-adjustments",
        key: "stockAdjustments",
        permission: "inventory.read",
        module: "inventory",
      },
      { href: "/inventory/stock-transfers", key: "stockTransfers", permission: "inventory.read", module: "inventory" },
      { href: "/inventory/stock-counts", key: "stockCounts", permission: "inventory.read", module: "inventory" },
      { href: "/inventory/reconciliation", key: "reconciliation", permission: "inventory.read", module: "inventory" },
    ],
  },
  {
    key: "purchases",
    items: [
      { href: "/purchase-requests", key: "purchaseRequests", permission: "purchases.read", module: "purchases" },
      { href: "/purchase-orders", key: "purchaseOrders", permission: "purchases.read", module: "purchases" },
      { href: "/purchases", key: "purchases", permission: "purchases.read", module: "purchases" },
      { href: "/purchases/returns", key: "purchaseReturns", permission: "purchases.read", module: "purchases" },
      { href: "/supplier-invoices", key: "supplierInvoices", permission: "purchases.read", module: "purchases" },
    ],
  },
  {
    key: "suppliers",
    items: [
      { href: "/suppliers", key: "suppliers", permission: "purchases.read", module: "purchases" },
      { href: "/payments", key: "payments", permission: "purchases.read", module: "purchases" },
      { href: "/payables", key: "payables", permission: "purchases.read", module: "purchases" },
    ],
  },
  {
    key: "customers",
    items: [
      { href: "/customers", key: "customers", permission: "customers.read", module: "customers" },
      { href: "/customers/groups", key: "customerGroups", permission: "customers.read", module: "customers" },
      { href: "/debts", key: "debts", permission: "debts.read", module: "customers" },
      { href: "/payment-requests", key: "paymentRequests", permission: "debts.read", module: "customers" },
    ],
  },
  { key: "locations", items: [{ href: "/settings/locations", key: "locations", permission: "settings.manage" }] },
  {
    key: "finance",
    items: [
      { href: "/expenses", key: "expenses", permission: "expenses.read", module: "expenses" },
      { href: "/expenses/categories", key: "expenseCategories", permission: "expenses.read", module: "expenses" },
    ],
  },
  {
    key: "accounting",
    items: [
      { href: "/accounting/reports", key: "financialStatements", permission: "accounting.read" },
      { href: "/accounting/journals", key: "journals", permission: "accounting.read" },
      { href: "/accounting/accounts", key: "chartOfAccounts", permission: "accounting.read" },
      { href: "/accounting/payment-accounts", key: "paymentAccounts", permission: "accounting.read" },
      { href: "/accounting/periods", key: "accountingPeriods", permission: "accounting.read" },
      { href: "/accounting/health", key: "ledgerHealth", permission: "accounting.read" },
    ],
  },
  {
    key: "employees",
    items: [
      { href: "/employees", key: "employeeDirectory", permission: "employees.read" },
      { href: "/activity", key: "activityLog", permission: "audit.read" },
      { href: "/settings/team", key: "team", permission: "users.manage" },
      { href: "/settings/roles", key: "roles", permission: "users.manage" },
    ],
  },
  {
    key: "intelligence",
    items: [
      { href: "/assistant", key: "assistant", permission: "ai.use" },
      { href: "/intelligence", key: "insights", permission: "reports.read" },
      { href: "/intelligence/stock", key: "stockAdvice", permission: "inventory.read" },
      { href: "/intelligence/findings", key: "findings", permission: "reports.read" },
    ],
  },
  {
    key: "reports",
    items: [
      { href: "/reports/sales", key: "reportSales", permission: "reports.read", module: "reports" },
      { href: "/reports/profit", key: "reportProfit", permission: "reports.read", module: "reports" },
      { href: "/reports/inventory", key: "reportInventory", permission: "reports.read", module: "reports" },
      { href: "/reports/receivables", key: "reportReceivables", permission: "reports.read", module: "reports" },
      { href: "/reports/purchases", key: "reportPurchases", permission: "reports.read", module: "reports" },
      { href: "/reports/payables", key: "reportPayables", permission: "reports.read", module: "reports" },
      { href: "/reports/branches", key: "reportBranches", permission: "reports.read", module: "reports" },
      { href: "/reports/employees", key: "reportEmployees", permission: "reports.read", module: "reports" },
    ],
  },
  {
    key: "settings",
    items: [
      { href: "/settings", key: "settings", permission: "settings.manage" },
      { href: "/settings/subscription", key: "subscription", permission: "settings.manage" },
      { href: "/settings/tills", key: "tills", permission: "pos.manage", module: "pos" },
      { href: "/settings/integrations", key: "integrations", permission: "integrations.manage" },
      {
        href: "/imports",
        key: "imports",
        permission: "inventory.create",
        anyOf: ["inventory.adjust", "customers.create", "purchases.create"],
      },
    ],
  },
];

export type NavAccess = { permissions: readonly PermissionKey[]; modules: readonly ModuleKey[] };

export function visibleGroups({ permissions, modules }: NavAccess): NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) =>
        (permissions.includes(item.permission) || (item.anyOf ?? []).some((key) => permissions.includes(key))) &&
        (!item.module || modules.includes(item.module)),
    ),
  })).filter((group) => group.items.length > 0);
}

/** The menu entry a path belongs to: the longest matching href, so /purchases/returns is not /purchases. */
export function activeHref(pathname: string): string | undefined {
  return NAV_GROUPS.flatMap((group) => group.items)
    .map((item) => item.href)
    .filter((href) => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];
}

/** Where a member starts: the first page they can use. */
export function homePath(access: NavAccess): string {
  return visibleGroups(access)[0]?.items[0]?.href ?? "/account";
}
