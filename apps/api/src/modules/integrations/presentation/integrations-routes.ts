import { Router } from "express";
import { asyncHandler } from "../../../lib/async.js";
import { requireAuth } from "../../../middleware/auth.js";
import { idempotent } from "../../../middleware/idempotency.js";
import { requirePermission, requireTenant } from "../../../middleware/tenant.js";
import * as controller from "./integrations-controller.js";
import * as hooks from "./hooks-controller.js";

/** Mounted at /api/v1/integrations. */
export const integrationsRouter = Router();
/** Mounted at /api/v1/payment-requests. */
export const paymentRequestsRouter = Router();

// Provider callbacks: no session; the unguessable token and the provider's signature authenticate them.
integrationsRouter.get("/hooks/whatsapp/:token", asyncHandler(hooks.verifyWhatsApp));
integrationsRouter.post("/hooks/whatsapp/:token", asyncHandler(hooks.receiveWhatsApp));

const manage = [requireAuth, requireTenant, requirePermission("integrations.manage")];

integrationsRouter.get("/overview", ...manage, asyncHandler(controller.overview));
integrationsRouter.get("/accounts", ...manage, asyncHandler(controller.listAccounts));
integrationsRouter.post("/accounts", ...manage, asyncHandler(controller.createAccount));
integrationsRouter.patch("/accounts/:id", ...manage, asyncHandler(controller.updateAccount));
integrationsRouter.delete("/accounts/:id", ...manage, asyncHandler(controller.deleteAccount));
integrationsRouter.post("/accounts/:id/test", ...manage, asyncHandler(controller.testAccount));

integrationsRouter.get("/webhooks", ...manage, asyncHandler(controller.listEndpoints));
integrationsRouter.post("/webhooks", ...manage, asyncHandler(controller.createEndpoint));
integrationsRouter.patch("/webhooks/:id", ...manage, asyncHandler(controller.updateEndpoint));
integrationsRouter.delete("/webhooks/:id", ...manage, asyncHandler(controller.deleteEndpoint));
integrationsRouter.post("/webhooks/:id/rotate-secret", ...manage, asyncHandler(controller.rotateEndpointSecret));
integrationsRouter.post("/webhooks/:id/test", ...manage, asyncHandler(controller.testEndpoint));
integrationsRouter.get("/deliveries", ...manage, asyncHandler(controller.listDeliveries));
integrationsRouter.post("/deliveries/:id/redeliver", ...manage, asyncHandler(controller.redeliver));

integrationsRouter.get("/api-keys", ...manage, asyncHandler(controller.listApiKeys));
integrationsRouter.post("/api-keys", ...manage, asyncHandler(controller.createApiKey));
integrationsRouter.post("/api-keys/:id/revoke", ...manage, asyncHandler(controller.revokeApiKey));

const read = [requireAuth, requireTenant, requirePermission("debts.read")];
const collect = [requireAuth, requireTenant, requirePermission("debts.collect")];
paymentRequestsRouter.get("/", ...read, asyncHandler(controller.listPaymentRequests));
paymentRequestsRouter.get("/:id", ...read, asyncHandler(controller.getPaymentRequest));
paymentRequestsRouter.post("/", ...collect, idempotent, asyncHandler(controller.createPaymentRequest));
paymentRequestsRouter.post("/:id/cancel", ...collect, asyncHandler(controller.cancelPaymentRequest));
paymentRequestsRouter.post("/:id/resolve", ...collect, idempotent, asyncHandler(controller.resolvePaymentRequest));
