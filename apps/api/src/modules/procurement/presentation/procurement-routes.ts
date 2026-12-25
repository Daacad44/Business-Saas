import { Router } from "express";
import { asyncHandler } from "../../../lib/async.js";
import { requireAuth } from "../../../middleware/auth.js";
import { idempotent } from "../../../middleware/idempotency.js";
import { requirePermission, requireTenant } from "../../../middleware/tenant.js";
import * as controller from "./procurement-controller.js";

const read = [requireAuth, requireTenant, requirePermission("purchases.read")];
const write = [requireAuth, requireTenant, requirePermission("purchases.create")];
const approve = [requireAuth, requireTenant, requirePermission("purchases.approve")];

/** Mounted at /api/v1/purchase-requests. */
export const purchaseRequestsRouter = Router();
purchaseRequestsRouter.get("/", ...read, asyncHandler(controller.listRequests));
purchaseRequestsRouter.get("/:id", ...read, asyncHandler(controller.getRequest));
purchaseRequestsRouter.post("/", ...write, idempotent, asyncHandler(controller.createRequest));
purchaseRequestsRouter.patch("/:id", ...write, asyncHandler(controller.updateRequest));
purchaseRequestsRouter.post("/:id/submit", ...write, asyncHandler(controller.moveRequest("SUBMITTED")));
purchaseRequestsRouter.post("/:id/approve", ...approve, asyncHandler(controller.moveRequest("APPROVED")));
purchaseRequestsRouter.post("/:id/reject", ...approve, asyncHandler(controller.moveRequest("REJECTED")));
purchaseRequestsRouter.post("/:id/cancel", ...write, asyncHandler(controller.moveRequest("CANCELLED")));
purchaseRequestsRouter.post("/:id/convert", ...write, idempotent, asyncHandler(controller.convertRequest));

/** Mounted at /api/v1/supplier-invoices. */
export const supplierInvoicesRouter = Router();
supplierInvoicesRouter.get("/", ...read, asyncHandler(controller.listInvoices));
supplierInvoicesRouter.get("/by-purchase/:id", ...read, asyncHandler(controller.invoiceForPurchase));
supplierInvoicesRouter.get("/:id", ...read, asyncHandler(controller.getInvoice));
supplierInvoicesRouter.post("/", ...write, idempotent, asyncHandler(controller.recordInvoice));
supplierInvoicesRouter.post("/:id/approve", ...approve, idempotent, asyncHandler(controller.approveInvoice));
