import { Router } from "express";
import { asyncHandler } from "../../../lib/async.js";
import { requireAuth } from "../../../middleware/auth.js";
import { requirePermission, requireTenant } from "../../../middleware/tenant.js";
import * as controller from "./crm-controller.js";

/** Mounted at /api/v1: customer groups and account statements. */
export const crmRouter = Router();

const base = [requireAuth, requireTenant];

crmRouter.get("/customer-groups", ...base, requirePermission("customers.read"), asyncHandler(controller.listGroups));
crmRouter.post(
  "/customer-groups",
  ...base,
  requirePermission("customers.update"),
  asyncHandler(controller.createGroup),
);
crmRouter.patch(
  "/customer-groups/:id",
  ...base,
  requirePermission("customers.update"),
  asyncHandler(controller.updateGroup),
);

// A statement shows balances owed, so it needs the money permission as well as the record's.
crmRouter.get(
  "/customers/:id/statement",
  ...base,
  requirePermission("customers.read", "debts.read"),
  asyncHandler(controller.customerStatement),
);
crmRouter.get(
  "/suppliers/:id/statement",
  ...base,
  requirePermission("purchases.read"),
  asyncHandler(controller.supplierStatement),
);
