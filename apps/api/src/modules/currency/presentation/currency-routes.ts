import { currencySettingsSchema } from "@daljir/validation";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../../../lib/async.js";
import { clientIp } from "../../../lib/business-setup.js";
import { sendData } from "../../../lib/response.js";
import { requireAuth } from "../../../middleware/auth.js";
import { requireAnyPermission, requireTenant } from "../../../middleware/tenant.js";
import * as service from "../application/currency-service.js";

/** Mounted at /api/v1/currency. */
export const currencyRouter = Router();

const member = [requireAuth, requireTenant];
const manage = [requireAuth, requireTenant, requireAnyPermission("settings.manage", "pos.manage")];

function actor(req: Request): service.CurrencyActor {
  return { businessId: req.tenant!.businessId, userId: req.auth!.userId, ipAddress: clientIp(req.ip) };
}

currencyRouter.get(
  "/",
  ...member,
  asyncHandler(async (req: Request, res: Response) =>
    sendData(res, await service.getCurrencySettings(req.tenant!.businessId)),
  ),
);
currencyRouter.put(
  "/",
  ...manage,
  asyncHandler(async (req: Request, res: Response) =>
    sendData(res, await service.setCurrencySettings(actor(req), currencySettingsSchema.parse(req.body))),
  ),
);
currencyRouter.get(
  "/rates",
  ...member,
  asyncHandler(async (req: Request, res: Response) => {
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) }).parse(req.query);
    return sendData(res, await service.listRates(req.tenant!.businessId, limit));
  }),
);
