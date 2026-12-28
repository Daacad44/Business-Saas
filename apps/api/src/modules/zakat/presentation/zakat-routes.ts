import { saveZakatSchema, zakatChoicesSchema, zakatPaidSchema } from "@daljir/validation";
import { Router, type Request, type Response } from "express";
import { asyncHandler } from "../../../lib/async.js";
import { clientIp } from "../../../lib/business-setup.js";
import { forbidden } from "../../../lib/errors.js";
import { sendData } from "../../../lib/response.js";
import { requireAuth } from "../../../middleware/auth.js";
import { idempotent } from "../../../middleware/idempotency.js";
import { requirePermission, requireTenant } from "../../../middleware/tenant.js";
import * as service from "../application/zakat-service.js";

/** Mounted at /api/v1/zakat (ADR-0020). */
export const zakatRouter = Router();

const read = [requireAuth, requireTenant, requirePermission("accounting.read")];
const manage = [requireAuth, requireTenant, requirePermission("accounting.manage")];

function actor(req: Request): service.ZakatActor {
  if (!req.tenant || !req.auth) throw forbidden();
  return {
    businessId: req.tenant.businessId,
    userId: req.auth.userId,
    ipAddress: clientIp(req.ip),
    permissions: req.tenant.permissions,
  };
}

const param = (req: Request) => String(req.params.id);

zakatRouter.get(
  "/figures",
  ...read,
  asyncHandler(async (req: Request, res: Response) => sendData(res, await service.getFigures(actor(req)))),
);
zakatRouter.post(
  "/preview",
  ...read,
  asyncHandler(async (req: Request, res: Response) =>
    sendData(res, await service.preview(actor(req), zakatChoicesSchema.parse(req.body))),
  ),
);
zakatRouter.get(
  "/calculations",
  ...read,
  asyncHandler(async (req: Request, res: Response) => sendData(res, await service.listCalculations(actor(req)))),
);
zakatRouter.post(
  "/calculations",
  ...manage,
  idempotent,
  asyncHandler(async (req: Request, res: Response) =>
    sendData(res, await service.saveCalculation(actor(req), saveZakatSchema.parse(req.body)), 201),
  ),
);
zakatRouter.post(
  "/calculations/:id/paid",
  ...manage,
  asyncHandler(async (req: Request, res: Response) =>
    sendData(res, await service.markPaid(actor(req), param(req), zakatPaidSchema.parse(req.body))),
  ),
);
