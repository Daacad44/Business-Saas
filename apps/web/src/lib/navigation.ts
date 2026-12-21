import type { PermissionKey } from "@daljir/types";

/** Every workspace menu entry with the permission its page needs. */
export const NAV_LINKS = [
  { href: "/dashboard", key: "dashboard", permission: "reports.read" },
  { href: "/pos", key: "pos", permission: "sales.create" },
  { href: "/sales", key: "sales", permission: "sales.read" },
  { href: "/invoices", key: "invoices", permission: "sales.read" },
  { href: "/inventory/products", key: "products", permission: "inventory.read" },
  { href: "/inventory/categories", key: "categories", permission: "inventory.read" },
  { href: "/inventory/units", key: "units", permission: "inventory.read" },
  { href: "/inventory/stock-levels", key: "stockLevels", permission: "inventory.read" },
  { href: "/inventory/stock-movements", key: "stockMovements", permission: "inventory.read" },
  { href: "/inventory/stock-adjustments", key: "stockAdjustments", permission: "inventory.read" },
  { href: "/inventory/stock-transfers", key: "stockTransfers", permission: "inventory.read" },
  { href: "/customers", key: "customers", permission: "customers.read" },
  { href: "/debts", key: "debts", permission: "debts.read" },
  { href: "/suppliers", key: "suppliers", permission: "purchases.read" },
  { href: "/purchase-orders", key: "purchaseOrders", permission: "purchases.read" },
  { href: "/purchases", key: "purchases", permission: "purchases.read" },
  { href: "/purchases/returns", key: "purchaseReturns", permission: "purchases.read" },
  { href: "/payments", key: "payments", permission: "purchases.read" },
  { href: "/payables", key: "payables", permission: "purchases.read" },
  { href: "/expenses", key: "expenses", permission: "expenses.read" },
  { href: "/expenses/categories", key: "expenseCategories", permission: "expenses.read" },
  { href: "/settings", key: "settings", permission: "settings.manage" },
  { href: "/settings/team", key: "team", permission: "users.manage" },
  { href: "/settings/roles", key: "roles", permission: "users.manage" },
  { href: "/settings/locations", key: "locations", permission: "settings.manage" },
] as const satisfies ReadonlyArray<{ href: string; key: string; permission: PermissionKey }>;

export function visibleLinks(permissions: ReadonlySet<PermissionKey>) {
  return NAV_LINKS.filter((link) => permissions.has(link.permission));
}

/** Where a member starts: the dashboard if they may see it, otherwise the first page they can use. */
export function homePath(permissions: Iterable<PermissionKey>): string {
  return visibleLinks(new Set(permissions))[0]?.href ?? "/dashboard";
}
