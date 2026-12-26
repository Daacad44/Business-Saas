import { Router } from "express";
import { asyncHandler } from "../../../lib/async.js";
import { requireAuth } from "../../../middleware/auth.js";
import { requirePlatformAdmin } from "../../../middleware/platform-admin.js";
import { requirePermission, requireTenant } from "../../../middleware/tenant.js";
import * as controller from "./subscription-controller.js";

export const subscriptionsRouter = Router();
subscriptionsRouter.get(
  "/current",
  requireAuth,
  requireTenant,
  requirePermission("settings.manage"),
  asyncHandler(controller.getCurrentSubscription),
);

/** Any signed-in user, so a new owner can pick a plan before the business exists. */
subscriptionsRouter.get("/plans", requireAuth, asyncHandler(controller.listAvailablePlans));

export const adminSubscriptionsRouter = Router();
adminSubscriptionsRouter.use(requireAuth, requirePlatformAdmin);
adminSubscriptionsRouter.get("/subscription-plans", asyncHandler(controller.listPlans));
adminSubscriptionsRouter.post("/subscription-plans", asyncHandler(controller.savePlan));
adminSubscriptionsRouter.post("/businesses/:id/subscription", asyncHandler(controller.changeTenantSubscription));
