import { Router } from "express";
import { asyncHandler } from "../../../lib/async.js";
import { requireAuth } from "../../../middleware/auth.js";
import { idempotent } from "../../../middleware/idempotency.js";
import { requirePermission, requireTenant } from "../../../middleware/tenant.js";
import * as controller from "./control-controller.js";

/** Mounted at /api/v1/inventory: counts, reservations, locations, reconciliation. */
export const inventoryControlRouter = Router();

const read = [requireAuth, requireTenant, requirePermission("inventory.read")];
const adjust = [requireAuth, requireTenant, requirePermission("inventory.adjust")];
const catalog = [requireAuth, requireTenant, requirePermission("inventory.create")];

inventoryControlRouter.get("/counts", ...read, asyncHandler(controller.listCounts));
inventoryControlRouter.get("/counts/:id", ...read, asyncHandler(controller.getCount));
inventoryControlRouter.post("/counts", ...adjust, idempotent, asyncHandler(controller.createCount));
inventoryControlRouter.patch("/counts/:id/items", ...adjust, asyncHandler(controller.recordCounts));
inventoryControlRouter.post("/counts/:id/post", ...adjust, idempotent, asyncHandler(controller.postCount));
inventoryControlRouter.post("/counts/:id/cancel", ...adjust, asyncHandler(controller.cancelCount));

inventoryControlRouter.get("/reservations", ...read, asyncHandler(controller.listReservations));
inventoryControlRouter.post("/reservations", ...adjust, idempotent, asyncHandler(controller.createReservation));
inventoryControlRouter.post("/reservations/:id/release", ...adjust, asyncHandler(controller.releaseReservation));

inventoryControlRouter.get("/locations", ...read, asyncHandler(controller.listLocations));
inventoryControlRouter.post("/locations", ...catalog, asyncHandler(controller.createLocation));
inventoryControlRouter.patch("/locations/:id", ...catalog, asyncHandler(controller.updateLocation));

inventoryControlRouter.get("/reconciliation", ...read, asyncHandler(controller.listReconciliationRuns));
inventoryControlRouter.post("/reconciliation", ...adjust, asyncHandler(controller.runReconciliation));
