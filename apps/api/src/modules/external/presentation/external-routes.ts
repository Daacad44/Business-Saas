import {
  createCustomerSchema,
  createPaymentRequestSchema,
  externalDebtsQuerySchema,
  externalListQuerySchema,
  externalSalesQuerySchema,
  externalStockQuerySchema,
} from "@daljir/validation";
import { Router, type Request, type Response } from "express";
import { asyncHandler } from "../../../lib/async.js";
import { badRequest, forbidden } from "../../../lib/errors.js";
import { sendData } from "../../../lib/response.js";
import { idempotent } from "../../../middleware/idempotency.js";
import { createPaymentRequest, getPaymentRequest, paymentRequestDto } from "../../integrations/index.js";
import * as service from "../application/external-service.js";
import { apiKeyRateLimit, requireApiKey, requireScope } from "./api-key-auth.js";

/**
 * The external API, mounted at /api/ext/v1. Authenticated with API keys
 * only (no cookies), rate limited per key, and a stable contract kept apart
 * from the web app's internal endpoints. See docs/04-API.
 */
export const externalRouter = Router();
externalRouter.use(apiKeyRateLimit, requireApiKey);

function tenant(req: Request) {
  if (!req.tenant || !req.auth) throw forbidden();
  return req.tenant;
}

const page = (res: Response, result: { rows: unknown[]; total: number }, query: { page: number; pageSize: number }) =>
  sendData(res, result.rows, 200, {
    page: query.page,
    pageSize: query.pageSize,
    total: result.total,
    totalPages: Math.ceil(result.total / query.pageSize),
  });

externalRouter.get(
  "/me",
  asyncHandler(async (req, res) => {
    const context = tenant(req);
    return sendData(res, {
      businessId: context.businessId,
      key: req.apiKey ? { name: req.apiKey.name, prefix: req.apiKey.prefix } : null,
      scopes: context.permissions,
    });
  }),
);

externalRouter.get(
  "/products",
  requireScope("inventory.read"),
  asyncHandler(async (req, res) => {
    const query = externalListQuerySchema.parse(req.query);
    return page(res, await service.listProducts(tenant(req), query), query);
  }),
);

externalRouter.get(
  "/stock",
  requireScope("inventory.read"),
  asyncHandler(async (req, res) => {
    const query = externalStockQuerySchema.parse(req.query);
    return page(res, await service.listStock(tenant(req), query), query);
  }),
);

externalRouter.get(
  "/customers",
  requireScope("customers.read"),
  asyncHandler(async (req, res) => {
    const query = externalListQuerySchema.parse(req.query);
    return page(res, await service.listCustomers(tenant(req), query), query);
  }),
);

externalRouter.post(
  "/customers",
  requireScope("customers.create"),
  idempotent,
  asyncHandler(async (req, res) => {
    const input = createCustomerSchema
      .pick({
        type: true,
        fullName: true,
        phone: true,
        email: true,
        address: true,
        notes: true,
      })
      .parse(req.body);
    return sendData(res, await service.createCustomer(tenant(req), req.auth!.userId, input), 201);
  }),
);

externalRouter.get(
  "/sales",
  requireScope("sales.read"),
  asyncHandler(async (req, res) => {
    const query = externalSalesQuerySchema.parse(req.query);
    if (query.from && query.to && query.from >= query.to) throw badRequest("from must be before to");
    return page(res, await service.listSales(tenant(req), query), query);
  }),
);

externalRouter.get(
  "/sales/:id",
  requireScope("sales.read"),
  asyncHandler(async (req, res) => sendData(res, await service.getSale(tenant(req), String(req.params.id)))),
);

externalRouter.get(
  "/debts",
  requireScope("debts.read"),
  asyncHandler(async (req, res) => {
    const query = externalDebtsQuerySchema.parse(req.query);
    return page(res, await service.listDebts(tenant(req), query), query);
  }),
);

const actorOf = (req: Request) => ({ businessId: tenant(req).businessId, userId: req.auth!.userId, ipAddress: null });

externalRouter.post(
  "/payment-requests",
  requireScope("debts.collect"),
  idempotent,
  asyncHandler(async (req, res) => {
    const input = createPaymentRequestSchema.parse(req.body);
    return sendData(res, paymentRequestDto(await createPaymentRequest(actorOf(req), input), false), 201);
  }),
);

externalRouter.get(
  "/payment-requests/:id",
  requireScope("debts.read"),
  asyncHandler(async (req, res) =>
    sendData(res, paymentRequestDto(await getPaymentRequest(actorOf(req), String(req.params.id)), false)),
  ),
);
