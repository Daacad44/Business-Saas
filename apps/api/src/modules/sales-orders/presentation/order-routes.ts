import { Router } from "express";
import { asyncHandler } from "../../../lib/async.js";
import { requireAuth } from "../../../middleware/auth.js";
import { idempotent } from "../../../middleware/idempotency.js";
import { requirePermission, requireTenant } from "../../../middleware/tenant.js";
import * as controller from "./order-controller.js";

/** Mounted at /api/v1/sales-orders: quotations and sales orders. */
export const salesOrdersRouter = Router();

const read = [requireAuth, requireTenant, requirePermission("sales.read")];
const sell = [requireAuth, requireTenant, requirePermission("sales.create")];
const update = [requireAuth, requireTenant, requirePermission("sales.update")];

salesOrdersRouter.get("/", ...read, asyncHandler(controller.list));
salesOrdersRouter.get("/:id", ...read, asyncHandler(controller.get));
salesOrdersRouter.post("/", ...sell, idempotent, asyncHandler(controller.create));
salesOrdersRouter.patch("/:id", ...sell, asyncHandler(controller.update));
salesOrdersRouter.post("/:id/confirm", ...sell, idempotent, asyncHandler(controller.confirm));
salesOrdersRouter.post("/:id/fulfil", ...sell, idempotent, asyncHandler(controller.fulfil));
salesOrdersRouter.post("/:id/cancel", ...update, idempotent, asyncHandler(controller.cancel));
