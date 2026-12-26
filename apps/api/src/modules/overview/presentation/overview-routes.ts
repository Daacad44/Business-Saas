import { overviewModuleSchema, overviewQuerySchema } from "@daljir/validation";
import type { OverviewModule, PermissionKey } from "@daljir/types";
import { Router, type NextFunction, type Request, type Response } from "express";
import { requireUnscoped } from "../../../lib/access-scope.js";
import { asyncHandler } from "../../../lib/async.js";
import { forbidden } from "../../../lib/errors.js";
import { sendData } from "../../../lib/response.js";
import { requireAuth } from "../../../middleware/auth.js";
import { requirePermission, requireTenant } from "../../../middleware/tenant.js";
import { alertsSummary } from "../application/alerts-service.js";
import { dashboardOverview } from "../application/dashboard-service.js";
import { moduleKpis } from "../application/kpi-service.js";

/** Mounted at /api/v1/overview. */
export const overviewRouter = Router();

function tenant(req: Request) {
  if (!req.tenant || !req.auth) throw forbidden();
  return req.tenant;
}

/** Who may see each module's headline cards: the same as its list page. */
const MODULE_ACCESS: Record<OverviewModule, { permission: PermissionKey; wholeBusiness: boolean }> = {
  products: { permission: "inventory.read", wholeBusiness: false },
  inventory: { permission: "inventory.read", wholeBusiness: false },
  sales: { permission: "sales.read", wholeBusiness: false },
  purchases: { permission: "purchases.read", wholeBusiness: true },
  customers: { permission: "customers.read", wholeBusiness: false },
  employees: { permission: "employees.read", wholeBusiness: false },
  finance: { permission: "accounting.read", wholeBusiness: true },
};

overviewRouter.get(
  "/dashboard",
  requireAuth,
  requireTenant,
  requirePermission("reports.read"),
  asyncHandler(async (req, res) => {
    const current = tenant(req);
    const { days } = overviewQuerySchema.parse(req.query);
    return sendData(res, await dashboardOverview({ tenant: current, permissions: new Set(current.permissions) }, days));
  }),
);

overviewRouter.get(
  "/alerts",
  requireAuth,
  requireTenant,
  asyncHandler(async (req, res) => sendData(res, await alertsSummary(tenant(req)))),
);

overviewRouter.get(
  "/kpis/:module",
  requireAuth,
  requireTenant,
  (req: Request, res: Response, next: NextFunction) => {
    const parsed = overviewModuleSchema.safeParse(req.params.module);
    if (!parsed.success) return next(forbidden());
    const access = MODULE_ACCESS[parsed.data];
    requirePermission(access.permission)(req, res, (error?: unknown) => {
      if (error || !access.wholeBusiness) return next(error);
      return requireUnscoped(req, res, next);
    });
  },
  asyncHandler(async (req, res) => {
    const module = overviewModuleSchema.parse(req.params.module);
    const { days } = overviewQuerySchema.parse(req.query);
    return sendData(res, await moduleKpis(tenant(req), module, days));
  }),
);
