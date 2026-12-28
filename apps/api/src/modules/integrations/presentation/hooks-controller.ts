import { createHmac } from "node:crypto";
import { decryptSecret, safeEqual, whatsAppDeliveryStatus, type WhatsAppCloudSecrets } from "@daljir/database";
import type { Request, Response } from "express";
import { AppError, notFound, unauthorized } from "../../../lib/errors.js";
import { integrationKey } from "../../../lib/integrations.js";
import { logger } from "../../../lib/logger.js";
import { prisma } from "../../../lib/prisma.js";
import { sendData } from "../../../lib/response.js";
import { receiveInboundMessages } from "../../assistant/application/whatsapp-assistant.js";

async function whatsAppAccount(token: unknown) {
  if (typeof token !== "string" || token.length < 16) throw notFound();
  const account = await prisma.integrationAccount.findUnique({ where: { callbackToken: token } });
  if (!account || account.provider !== "WHATSAPP_CLOUD") throw notFound();
  return { account, secrets: decryptSecret<WhatsAppCloudSecrets>(integrationKey(), account.secretCiphertext) };
}

/** Meta's subscription check: echo the challenge when the verify token matches. */
export async function verifyWhatsApp(req: Request, res: Response) {
  const { secrets } = await whatsAppAccount(req.params.token);
  const mode = req.query["hub.mode"];
  const verifyToken = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode !== "subscribe" || typeof verifyToken !== "string" || !secrets.verifyToken) throw unauthorized();
  if (!safeEqual(verifyToken, secrets.verifyToken)) throw unauthorized("Verify token does not match");
  res
    .status(200)
    .type("text/plain")
    .send(typeof challenge === "string" ? challenge : "");
}

type StatusUpdate = { id?: string; status?: string; errors?: Array<{ title?: string; message?: string }> };
type InboundMessage = { id?: string; from?: string; type?: string; text?: { body?: string } };
type WhatsAppHook = {
  entry?: Array<{ changes?: Array<{ value?: { statuses?: StatusUpdate[]; messages?: InboundMessage[] } }> }>;
};

/**
 * Delivery receipts from WhatsApp. The body must be signed with the app
 * secret (X-Hub-Signature-256); unsigned or wrongly signed calls are refused.
 * Updates only messages of the business that owns this callback URL.
 */
export async function receiveWhatsApp(req: Request, res: Response) {
  const { account, secrets } = await whatsAppAccount(req.params.token);
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  const header = req.get("x-hub-signature-256");
  if (!raw || !header || !secrets.appSecret) throw unauthorized("Missing signature");
  const expected = `sha256=${createHmac("sha256", secrets.appSecret).update(raw).digest("hex")}`;
  if (!safeEqual(header, expected)) throw new AppError(401, "BAD_SIGNATURE", "Signature does not match");

  const body = req.body as WhatsAppHook;
  let updated = 0;
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const update of change.value?.statuses ?? []) {
        const status = update.status ? whatsAppDeliveryStatus(update.status) : null;
        if (!update.id || !status) continue;
        const now = new Date();
        const result = await prisma.whatsAppMessage.updateMany({
          // Never move a delivered message back to "sent".
          where: {
            businessId: account.businessId,
            providerMessageId: update.id,
            ...(status === "SENT" ? { status: { in: ["QUEUED", "SENT"] } } : {}),
          },
          data: {
            status,
            ...(status === "SENT" ? { sentAt: now } : {}),
            ...(status === "DELIVERED" ? { deliveredAt: now } : {}),
            ...(status === "FAILED"
              ? { errorMessage: update.errors?.[0]?.title ?? update.errors?.[0]?.message ?? "Delivery failed" }
              : {}),
          },
        });
        updated += result.count;
      }
    }
  }
  if (updated) logger.info("WhatsApp delivery receipts applied", { businessId: account.businessId, updated });

  // Messages people sent to the business's number: members get the assistant (ADR-0016).
  const texts = (body.entry ?? [])
    .flatMap((entry) => entry.changes ?? [])
    .flatMap((change) => change.value?.messages ?? [])
    .filter((message) => message.type === "text" && message.id && message.from && message.text?.body)
    .map((message) => ({ id: message.id!, from: message.from!, text: message.text!.body! }));
  const accepted = texts.length ? await receiveInboundMessages(account.businessId, texts) : 0;
  return sendData(res, { received: true, updated, messages: accepted });
}
