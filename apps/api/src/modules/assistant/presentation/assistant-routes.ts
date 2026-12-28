import type { AiConversationSummary } from "@daljir/types";
import { assistantMessageSchema } from "@daljir/validation";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../../../lib/async.js";
import { clientIp } from "../../../lib/business-setup.js";
import { badRequest, forbidden } from "../../../lib/errors.js";
import { sendData } from "../../../lib/response.js";
import { requireAuth } from "../../../middleware/auth.js";
import { idempotent } from "../../../middleware/idempotency.js";
import { requirePermission, requireTenant } from "../../../middleware/tenant.js";
import { claudeAvailable } from "../application/claude-engine.js";
import * as service from "../application/assistant-service.js";
import * as brief from "../application/morning-brief-service.js";

/** Mounted at /api/v1/assistant. */
export const assistantRouter = Router();
const guard = [requireAuth, requireTenant, requirePermission("ai.use")];

function actor(req: Request): service.AssistantActor {
  if (!req.tenant || !req.auth) throw forbidden();
  return { tenant: req.tenant, userId: req.auth.userId, ipAddress: clientIp(req.ip) };
}
function id(req: Request) {
  const value = req.params.id;
  if (typeof value !== "string" || !value) throw badRequest("Missing id");
  return value;
}
const conversationDto = (row: {
  id: string;
  title: string;
  updatedAt: Date;
  createdAt: Date;
}): AiConversationSummary => ({
  id: row.id,
  title: row.title,
  updatedAt: row.updatedAt.toISOString(),
  createdAt: row.createdAt.toISOString(),
});

assistantRouter.get(
  "/status",
  ...guard,
  asyncHandler(async (_req: Request, res: Response) =>
    sendData(res, { engine: claudeAvailable() ? "claude" : "rules" }),
  ),
);
assistantRouter.get(
  "/conversations",
  ...guard,
  asyncHandler(async (req, res) => sendData(res, (await service.listConversations(actor(req))).map(conversationDto))),
);
assistantRouter.get(
  "/conversations/:id",
  ...guard,
  asyncHandler(async (req, res) => {
    const { conversation, messages } = await service.getConversation(actor(req), id(req));
    return sendData(res, { conversation: conversationDto(conversation), messages: messages.map(service.messageDto) });
  }),
);
assistantRouter.delete(
  "/conversations/:id",
  ...guard,
  asyncHandler(async (req, res) => {
    await service.deleteConversation(actor(req), id(req));
    return sendData(res, { deleted: true });
  }),
);

async function postMessage(req: Request, res: Response) {
  const input = assistantMessageSchema.parse(req.body);
  const conversationId = typeof req.params.id === "string" ? req.params.id : null;
  const result = await service.ask(actor(req), conversationId, input.content, input.locale);
  return sendData(
    res,
    {
      conversation: conversationDto(result.conversation),
      messages: [service.messageDto(result.question), service.messageDto(result.answer)],
    },
    201,
  );
}
assistantRouter.post("/conversations", ...guard, asyncHandler(postMessage));
assistantRouter.post("/conversations/:id/messages", ...guard, asyncHandler(postMessage));

assistantRouter.post(
  "/proposals/:id/confirm",
  ...guard,
  idempotent,
  asyncHandler(async (req, res) =>
    sendData(res, service.proposalDto(await service.confirmProposal(actor(req), id(req)))),
  ),
);
assistantRouter.post(
  "/proposals/:id/reject",
  ...guard,
  asyncHandler(async (req, res) =>
    sendData(res, service.proposalDto(await service.rejectProposal(actor(req), id(req)))),
  ),
);

// Morning brief: yesterday's figures at 07:00 (ADR-0016). Shows sales, so it needs reports.read.
const briefGuard = [requireAuth, requireTenant, requirePermission("reports.read")];
const briefSettingsSchema = z.object({ enabled: z.boolean(), channel: z.enum(["WHATSAPP", "EMAIL"]) });
function person(req: Request) {
  if (!req.tenant || !req.auth) throw forbidden();
  return { tenant: req.tenant, userId: req.auth.userId };
}
assistantRouter.get(
  "/morning-brief",
  ...briefGuard,
  asyncHandler(async (req, res) => sendData(res, await brief.getBriefSettings(person(req)))),
);
assistantRouter.put(
  "/morning-brief",
  ...briefGuard,
  asyncHandler(async (req, res) =>
    sendData(res, await brief.saveBriefSettings(person(req), briefSettingsSchema.parse(req.body))),
  ),
);
assistantRouter.post(
  "/morning-brief/send",
  ...briefGuard,
  asyncHandler(async (req, res) => sendData(res, await brief.sendBriefNow(person(req)))),
);
