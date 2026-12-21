import { Router } from "express";
import { asyncHandler } from "../../lib/async.js";
import { requireAuth } from "../../middleware/auth.js";
import { requirePermission, requireTenant } from "../../middleware/tenant.js";
import * as warehousesService from "./warehouses.service.js";

export const warehousesRouter = Router();

// Any member may READ locations: the POS, stock, purchase and expense screens all need them.
// Only settings.manage may change them.
warehousesRouter.get("/", requireAuth, requireTenant, asyncHandler(warehousesService.listWarehouses));
warehousesRouter.post(
  "/",
  requireAuth,
  requireTenant,
  requirePermission("settings.manage"),
  asyncHandler(warehousesService.createWarehouse),
);
warehousesRouter.patch(
  "/:id",
  requireAuth,
  requireTenant,
  requirePermission("settings.manage"),
  asyncHandler(warehousesService.updateWarehouse),
);
