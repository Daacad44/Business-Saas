import { Router } from "express";
import { asyncHandler } from "../../lib/async.js";
import { requireAuth } from "../../middleware/auth.js";
import { requirePermission, requireTenant } from "../../middleware/tenant.js";
import * as branchesService from "./branches.service.js";

export const branchesRouter = Router();

// Any member may READ locations: the POS, stock, purchase and expense screens all need them.
// Only settings.manage may change them.
branchesRouter.get("/", requireAuth, requireTenant, asyncHandler(branchesService.listBranches));
branchesRouter.post(
  "/",
  requireAuth,
  requireTenant,
  requirePermission("settings.manage"),
  asyncHandler(branchesService.createBranch),
);
branchesRouter.patch(
  "/:id",
  requireAuth,
  requireTenant,
  requirePermission("settings.manage"),
  asyncHandler(branchesService.updateBranch),
);
