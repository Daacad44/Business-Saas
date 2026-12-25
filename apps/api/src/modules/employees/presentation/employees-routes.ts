import { Router } from "express";
import { requireUnscoped } from "../../../lib/access-scope.js";
import { asyncHandler } from "../../../lib/async.js";
import { requireAuth } from "../../../middleware/auth.js";
import { requireAnyPermission, requirePermission, requireTenant } from "../../../middleware/tenant.js";
import * as controller from "./employees-controller.js";

/** Mounted at /api/v1/employees. */
export const employeesRouter = Router();
/** Mounted at /api/v1/activity: the business-wide activity log. */
export const activityRouter = Router();

const read = [requireAuth, requireTenant, requireAnyPermission("employees.read", "users.manage")];
const manage = [requireAuth, requireTenant, requirePermission("users.manage")];

employeesRouter.get("/", ...read, asyncHandler(controller.list));
employeesRouter.get("/:id", ...read, asyncHandler(controller.get));
employeesRouter.get("/:id/activity", ...read, asyncHandler(controller.employeeActivity));
employeesRouter.patch("/:id", ...manage, asyncHandler(controller.update));
employeesRouter.put("/:id/assignments", ...manage, asyncHandler(controller.assignments));

const audit = [requireAuth, requireTenant, requirePermission("audit.read"), requireUnscoped];
activityRouter.get("/", ...audit, asyncHandler(controller.activity));
activityRouter.get("/filters", ...audit, asyncHandler(controller.activityFilters));
