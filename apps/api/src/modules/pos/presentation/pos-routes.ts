import { Router } from "express";
import { asyncHandler } from "../../../lib/async.js";
import { requireAuth } from "../../../middleware/auth.js";
import { idempotent } from "../../../middleware/idempotency.js";
import { requireAnyPermission, requirePermission, requireTenant } from "../../../middleware/tenant.js";
import * as controller from "./pos-controller.js";

/** Mounted at /api/v1/pos. */
export const posRouter = Router();

const sell = [requireAuth, requireTenant, requirePermission("sales.create")];
const read = [requireAuth, requireTenant, requirePermission("sales.read")];
const manage = [requireAuth, requireTenant, requirePermission("pos.manage")];
const tills = [requireAuth, requireTenant, requireAnyPermission("sales.create", "pos.manage")];
const settings = [requireAuth, requireTenant, requirePermission("settings.manage")];

posRouter.get("/terminals", ...tills, asyncHandler(controller.listTerminals));
posRouter.post("/terminals", ...manage, asyncHandler(controller.createTerminal));
posRouter.patch("/terminals/:id", ...manage, asyncHandler(controller.updateTerminal));

posRouter.get("/sessions", ...tills, asyncHandler(controller.listSessions));
posRouter.get("/sessions/current", ...sell, asyncHandler(controller.currentSession));
posRouter.post("/sessions", ...sell, idempotent, asyncHandler(controller.openSession));
posRouter.get("/sessions/:id", ...tills, asyncHandler(controller.getSession));
posRouter.post("/sessions/:id/close", ...tills, idempotent, asyncHandler(controller.closeSession));

posRouter.get("/catalog", ...sell, asyncHandler(controller.getCatalog));
posRouter.post("/checkout", ...sell, idempotent, asyncHandler(controller.postCheckout));
posRouter.post("/sync", ...sell, idempotent, asyncHandler(controller.postSync));
posRouter.post("/heartbeat", ...sell, asyncHandler(controller.postHeartbeat));
posRouter.get("/transactions", ...tills, asyncHandler(controller.listTransactions));
posRouter.post("/transactions/:id/resolve", ...manage, idempotent, asyncHandler(controller.resolveTransaction));

posRouter.get("/mobile-money", ...sell, asyncHandler(controller.getMobileMoney));
posRouter.post("/mobile-charges", ...sell, idempotent, asyncHandler(controller.postMobileCharge));
posRouter.get("/mobile-charges/:id", ...sell, asyncHandler(controller.getMobileCharge));
posRouter.post("/mobile-charges/:id/cancel", ...sell, asyncHandler(controller.cancelMobileCharge));

posRouter.get("/receipts/:saleId", ...read, asyncHandler(controller.getReceipt));
posRouter.post("/receipts/:saleId/print", ...read, asyncHandler(controller.printReceipt));

posRouter.get("/discount-policy", ...tills, asyncHandler(controller.getDiscountPolicy));
posRouter.put("/discount-policy", ...settings, asyncHandler(controller.setDiscountPolicy));
