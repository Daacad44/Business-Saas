import { decryptSecret } from "@daljir/database";
import {
  createApiKeySchema,
  createIntegrationAccountSchema,
  createPaymentRequestSchema,
  createWebhookEndpointSchema,
  paymentRequestQuerySchema,
  resolvePaymentRequestSchema,
  testIntegrationAccountSchema,
  updateIntegrationAccountSchema,
  updateWebhookEndpointSchema,
  webhookDeliveryQuerySchema,
} from "@daljir/validation";
import type { Request, Response } from "express";
import { clientIp } from "../../../lib/business-setup.js";
import { badRequest, forbidden } from "../../../lib/errors.js";
import { integrationKey } from "../../../lib/integrations.js";
import { sendData } from "../../../lib/response.js";
import { dispatchNotification } from "../../notifications/service.js";
import * as accounts from "../application/accounts-service.js";
import * as keys from "../application/api-keys-service.js";
import { overview as loadOverview } from "../application/overview-service.js";
import * as requests from "../application/payment-requests-service.js";
import * as webhooks from "../application/webhooks-service.js";
import { accountDto, apiKeyDto, deliveryDto, endpointDto, paymentRequestDto } from "./dto.js";

function actor(req: Request) {
  if (!req.tenant || !req.auth) throw forbidden();
  return { businessId: req.tenant.businessId, userId: req.auth.userId, ipAddress: clientIp(req.ip) };
}

function id(req: Request) {
  const value = req.params.id;
  if (typeof value !== "string" || !value) throw badRequest("Missing id");
  return value;
}

const pageMeta = (query: { page: number; pageSize: number }, total: number) => ({
  page: query.page,
  pageSize: query.pageSize,
  total,
  totalPages: Math.ceil(total / query.pageSize),
});

// ---- Overview ----
export async function overview(req: Request, res: Response) {
  return sendData(res, await loadOverview(actor(req)));
}

// ---- Accounts ----
export async function listAccounts(req: Request, res: Response) {
  return sendData(res, (await accounts.listAccounts(actor(req))).map(accountDto));
}
export async function createAccount(req: Request, res: Response) {
  const input = createIntegrationAccountSchema.parse(req.body);
  return sendData(res, accountDto(await accounts.createAccount(actor(req), input)), 201);
}
export async function updateAccount(req: Request, res: Response) {
  const input = updateIntegrationAccountSchema.parse(req.body);
  return sendData(res, accountDto(await accounts.updateAccount(actor(req), id(req), input)));
}
export async function deleteAccount(req: Request, res: Response) {
  await accounts.deleteAccount(actor(req), id(req));
  return sendData(res, { deleted: true });
}

/**
 * Checks an account. Messaging accounts send a real test message to `to`;
 * payment accounts are only checked for complete settings, because the only
 * way to test a wallet charge is to charge someone.
 */
export async function testAccount(req: Request, res: Response) {
  const who = actor(req);
  const input = testIntegrationAccountSchema.parse(req.body ?? {});
  const account = await accounts.getAccount(who, id(req));
  let error: string | null = null;
  try {
    decryptSecret(integrationKey(), account.secretCiphertext);
  } catch {
    error = "The saved secrets cannot be read; enter them again";
  }
  if (!error && account.kind === "MESSAGING") {
    if (!input.to) throw badRequest("Give a phone number to send the test message to");
    const result = await dispatchNotification({
      businessId: who.businessId,
      channel: account.provider === "WHATSAPP_CLOUD" ? "WHATSAPP" : "SMS",
      to: input.to,
      content: "Daljir One: this is a test message from your connected account.",
      userId: who.userId,
      maxAttempts: 1,
    });
    if (result.status === "FAILED") error = "The provider did not accept the message; check the settings";
  }
  const updated = await accounts.recordCheck(account.id, error);
  return sendData(res, { ok: error === null, error, account: accountDto(updated) });
}

// ---- Payment requests ----
export async function listPaymentRequests(req: Request, res: Response) {
  const query = paymentRequestQuerySchema.parse(req.query);
  const { rows, total } = await requests.listPaymentRequests(actor(req), query);
  return sendData(
    res,
    rows.map((row) => paymentRequestDto(row)),
    200,
    pageMeta(query, total),
  );
}
export async function getPaymentRequest(req: Request, res: Response) {
  return sendData(res, paymentRequestDto(await requests.getPaymentRequest(actor(req), id(req))));
}
export async function createPaymentRequest(req: Request, res: Response) {
  const input = createPaymentRequestSchema.parse(req.body);
  return sendData(res, paymentRequestDto(await requests.createPaymentRequest(actor(req), input)), 201);
}
export async function cancelPaymentRequest(req: Request, res: Response) {
  return sendData(res, paymentRequestDto(await requests.cancelPaymentRequest(actor(req), id(req))));
}
export async function resolvePaymentRequest(req: Request, res: Response) {
  const input = resolvePaymentRequestSchema.parse(req.body);
  return sendData(res, paymentRequestDto(await requests.resolvePaymentRequest(actor(req), id(req), input)));
}

// ---- Webhooks ----
export async function listEndpoints(req: Request, res: Response) {
  return sendData(
    res,
    (await webhooks.listEndpoints(actor(req))).map((row) => endpointDto(row)),
  );
}
export async function createEndpoint(req: Request, res: Response) {
  const { endpoint, secret } = await webhooks.createEndpoint(actor(req), createWebhookEndpointSchema.parse(req.body));
  return sendData(res, endpointDto(endpoint, secret), 201);
}
export async function updateEndpoint(req: Request, res: Response) {
  const input = updateWebhookEndpointSchema.parse(req.body);
  return sendData(res, endpointDto(await webhooks.updateEndpoint(actor(req), id(req), input)));
}
export async function rotateEndpointSecret(req: Request, res: Response) {
  const { endpoint, secret } = await webhooks.rotateSecret(actor(req), id(req));
  return sendData(res, endpointDto(endpoint, secret));
}
export async function deleteEndpoint(req: Request, res: Response) {
  await webhooks.deleteEndpoint(actor(req), id(req));
  return sendData(res, { deleted: true });
}
export async function testEndpoint(req: Request, res: Response) {
  return sendData(res, deliveryDto(await webhooks.sendTestEvent(actor(req), id(req))), 201);
}
export async function listDeliveries(req: Request, res: Response) {
  const query = webhookDeliveryQuerySchema.parse(req.query);
  const { rows, total } = await webhooks.listDeliveries(actor(req), query);
  return sendData(res, rows.map(deliveryDto), 200, pageMeta(query, total));
}
export async function redeliver(req: Request, res: Response) {
  return sendData(res, deliveryDto(await webhooks.redeliver(actor(req), id(req))));
}

// ---- API keys ----
export async function listApiKeys(req: Request, res: Response) {
  return sendData(
    res,
    (await keys.listKeys(actor(req))).map((row) => apiKeyDto(row)),
  );
}
export async function createApiKey(req: Request, res: Response) {
  const input = createApiKeySchema.parse(req.body);
  const { row, key } = await keys.createKey({ ...actor(req), permissions: req.tenant!.permissions }, input);
  return sendData(res, apiKeyDto(row, key), 201);
}
export async function revokeApiKey(req: Request, res: Response) {
  return sendData(res, apiKeyDto(await keys.revokeKey(actor(req), id(req))));
}
