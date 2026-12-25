import type { AlertsSummary, PermissionKey } from "@daljir/types";
import { prisma } from "../../../lib/prisma.js";
import type { TenantContext } from "../../../types/express.js";
import { overdueDebtWhere, resolveBusinessTimezone } from "../../customers/timezone.js";
import { lowStockCount } from "../../reports/lib/raw.js";

async function overdueCount(businessId: string, branchIds: string[] | undefined) {
  const timeZone = await resolveBusinessTimezone(businessId);
  return prisma.customerDebt.count({
    where: {
      businessId,
      ...overdueDebtWhere(new Date(), timeZone),
      ...(branchIds ? { invoice: { sale: { branchId: { in: branchIds } } } } : {}),
    },
  });
}

/**
 * What needs someone's attention now, counted from live data: the bell in
 * the top bar. Each line appears only for members who may open its page.
 */
export async function alertsSummary(tenant: TenantContext): Promise<AlertsSummary> {
  const businessId = tenant.businessId;
  const can = (key: PermissionKey) => tenant.permissions.includes(key);
  const branchIds = tenant.scope?.branchIds;
  const warehouseIds = tenant.scope?.warehouseIds;
  const items: AlertsSummary["items"] = [];

  const [lowStock, overdue, findings, uncertain] = await Promise.all([
    can("inventory.read") ? lowStockCount({ businessId, warehouseIds }) : null,
    can("debts.read") ? overdueCount(businessId, branchIds) : null,
    can("reports.read")
      ? prisma.intelligenceFinding.count({
          where: {
            businessId,
            status: "OPEN",
            ...(branchIds ? { OR: [{ branchId: null }, { branchId: { in: branchIds } }] } : {}),
          },
        })
      : null,
    can("debts.read") && tenant.scope === null
      ? prisma.paymentRequest.count({ where: { businessId, status: "UNKNOWN" } })
      : null,
  ]);

  if (lowStock) items.push({ key: "lowStock", count: lowStock, href: "/reports/inventory" });
  if (overdue) items.push({ key: "overdueDebts", count: overdue, href: "/debts" });
  if (findings) items.push({ key: "openFindings", count: findings, href: "/intelligence/findings" });
  if (uncertain) items.push({ key: "uncertainPayments", count: uncertain, href: "/payment-requests" });
  return { total: items.reduce((sum, item) => sum + item.count, 0), items };
}
