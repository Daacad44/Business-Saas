import {
  findingsQuerySchema,
  forecastQuerySchema,
  insightsQuerySchema,
  reorderPurchaseOrderSchema,
  reorderQuerySchema,
  reviewFindingSchema,
} from "@daljir/validation";
import { Router, type Request } from "express";
import { asyncHandler } from "../../../lib/async.js";
import { clientIp } from "../../../lib/business-setup.js";
import { badRequest, forbidden } from "../../../lib/errors.js";
import { sendData } from "../../../lib/response.js";
import { requireAuth } from "../../../middleware/auth.js";
import { idempotent } from "../../../middleware/idempotency.js";
import { requirePermission, requireTenant } from "../../../middleware/tenant.js";
import { createReorderPurchaseOrder } from "../application/actions-service.js";
import { listFindings, reviewFinding, scanNow } from "../application/findings-service.js";
import { salesInsights } from "../application/insights-service.js";
import { forecasts, reorderRecommendations } from "../application/stock-service.js";

/** Mounted at /api/v1/intelligence. */
export const intelligenceRouter = Router();

function tenant(req: Request) {
  if (!req.tenant || !req.auth) throw forbidden();
  return req.tenant;
}
const reports = [requireAuth, requireTenant, requirePermission("reports.read")];
const inventory = [requireAuth, requireTenant, requirePermission("inventory.read")];

intelligenceRouter.get(
  "/insights",
  ...reports,
  asyncHandler(async (req, res) =>
    sendData(res, await salesInsights(tenant(req), insightsQuerySchema.parse(req.query).days)),
  ),
);

intelligenceRouter.get(
  "/forecast",
  ...inventory,
  asyncHandler(async (req, res) => {
    const query = forecastQuerySchema.parse(req.query);
    const { rows, total } = await forecasts(tenant(req), query);
    return sendData(res, rows, 200, {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    });
  }),
);

intelligenceRouter.get(
  "/reorder",
  ...inventory,
  asyncHandler(async (req, res) =>
    sendData(res, await reorderRecommendations(tenant(req), reorderQuerySchema.parse(req.query))),
  ),
);

intelligenceRouter.post(
  "/reorder/purchase-orders",
  requireAuth,
  requireTenant,
  requirePermission("purchases.create"),
  idempotent,
  asyncHandler(async (req, res) => {
    const input = reorderPurchaseOrderSchema.parse(req.body);
    const order = await createReorderPurchaseOrder(
      { tenant: tenant(req), userId: req.auth!.userId, ipAddress: clientIp(req.ip) },
      input,
      "reorder_page",
    );
    return sendData(res, { id: order.id, orderNumber: order.orderNumber, status: order.status }, 201);
  }),
);

intelligenceRouter.get(
  "/findings",
  ...reports,
  asyncHandler(async (req, res) => {
    const query = findingsQuerySchema.parse(req.query);
    const { rows, total } = await listFindings(tenant(req), query);
    return sendData(res, rows, 200, {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    });
  }),
);

intelligenceRouter.patch(
  "/findings/:id",
  ...reports,
  asyncHandler(async (req, res) => {
    const findingId = req.params.id;
    if (typeof findingId !== "string") throw badRequest("Missing id");
    await reviewFinding(
      tenant(req),
      req.auth!.userId,
      clientIp(req.ip),
      findingId,
      reviewFindingSchema.parse(req.body),
    );
    return sendData(res, { reviewed: true });
  }),
);

intelligenceRouter.post(
  "/findings/scan",
  ...reports,
  asyncHandler(async (req, res) => sendData(res, await scanNow(tenant(req)))),
);
