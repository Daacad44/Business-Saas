import type { AiMessageSummary, AiProposalSummary } from "@daljir/types";
import { reorderPurchaseOrderSchema } from "@daljir/validation";
import type { AiActionProposal, AiMessage, Prisma } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { env } from "../../../lib/env.js";
import { AppError, conflict, forbidden, notFound } from "../../../lib/errors.js";
import { logger } from "../../../lib/logger.js";
import { prisma } from "../../../lib/prisma.js";
import type { TenantContext } from "../../../types/express.js";
import { createReorderPurchaseOrder } from "../../intelligence/application/actions-service.js";
import { claudeAvailable, claudeEngine } from "./claude-engine.js";
import type { EngineResult, Locale } from "./engine-types.js";
import { rulesEngine } from "./rules-engine.js";

export type AssistantActor = { tenant: TenantContext; userId: string; ipAddress: string | null };

const PROPOSAL_TTL_MS = 24 * 60 * 60_000;

export function proposalDto(row: AiActionProposal): AiProposalSummary {
  const expired = row.status === "PROPOSED" && row.expiresAt < new Date();
  return {
    id: row.id,
    kind: row.kind,
    payload: row.payload as Record<string, unknown>,
    status: expired ? "EXPIRED" : row.status,
    resultRef: row.resultRef,
    error: row.error,
    expiresAt: row.expiresAt.toISOString(),
  };
}

export function messageDto(row: AiMessage & { proposal: AiActionProposal | null }): AiMessageSummary {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    toolCalls: (row.toolCalls ?? []) as AiMessageSummary["toolCalls"],
    engine: row.engine,
    proposal: row.proposal ? proposalDto(row.proposal) : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** A person sees only their own conversations, in the current business. */
async function ownConversation(actor: AssistantActor, id: string) {
  const conversation = await prisma.aiConversation.findFirst({
    where: { id, businessId: actor.tenant.businessId, userId: actor.userId },
  });
  if (!conversation) throw notFound("Conversation not found");
  return conversation;
}

export function listConversations(actor: AssistantActor) {
  return prisma.aiConversation.findMany({
    where: { businessId: actor.tenant.businessId, userId: actor.userId },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });
}

export async function getConversation(actor: AssistantActor, id: string) {
  const conversation = await ownConversation(actor, id);
  const messages = await prisma.aiMessage.findMany({
    where: { conversationId: conversation.id },
    include: { proposal: true },
    orderBy: { createdAt: "asc" },
  });
  return { conversation, messages };
}

export async function deleteConversation(actor: AssistantActor, id: string) {
  const conversation = await ownConversation(actor, id);
  await prisma.aiConversation.delete({ where: { id: conversation.id } });
}

async function checkDailyLimit(actor: AssistantActor) {
  const asked = await prisma.aiMessage.count({
    where: {
      businessId: actor.tenant.businessId,
      role: "USER",
      conversation: { userId: actor.userId },
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) },
    },
  });
  if (asked >= env.AI_DAILY_MESSAGE_LIMIT) {
    throw new AppError(429, "AI_LIMIT_REACHED", "You have reached today's limit of questions to the assistant");
  }
}

/**
 * Answers a question. Claude when configured, falling back to the built-in
 * rules if the model cannot be reached; both use the same read-only tools
 * and the asker's permissions. A suggested action is stored as a proposal.
 */
export async function ask(
  actor: AssistantActor,
  conversationId: string | null,
  content: string,
  locale: Locale,
  channel: "WEB" | "WHATSAPP" = "WEB",
) {
  await checkDailyLimit(actor);
  const conversation = conversationId
    ? await ownConversation(actor, conversationId)
    : await prisma.aiConversation.create({
        data: { businessId: actor.tenant.businessId, userId: actor.userId, title: content.slice(0, 80), channel },
      });
  const history = await prisma.aiMessage.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { role: true, content: true },
  });
  const question = await prisma.aiMessage.create({
    data: { businessId: actor.tenant.businessId, conversationId: conversation.id, role: "USER", content },
  });
  const business = await prisma.business.findUniqueOrThrow({
    where: { id: actor.tenant.businessId },
    select: { name: true, currency: true },
  });

  let result: EngineResult;
  if (claudeAvailable()) {
    try {
      result = await claudeEngine({
        tenant: actor.tenant,
        userId: actor.userId,
        text: content,
        history: history.reverse(),
        locale,
        businessName: business.name,
        currency: business.currency,
      });
    } catch (error) {
      logger.error("Claude unavailable; answering with rules", {
        error: error instanceof Error ? error.message : "unknown error",
      });
      result = await rulesEngine({
        tenant: actor.tenant,
        userId: actor.userId,
        text: content,
        locale,
        currency: business.currency,
      });
    }
  } else {
    result = await rulesEngine({
      tenant: actor.tenant,
      userId: actor.userId,
      text: content,
      locale,
      currency: business.currency,
    });
  }

  const answer = await prisma.$transaction(async (tx) => {
    const proposal = result.proposal
      ? await tx.aiActionProposal.create({
          data: {
            businessId: actor.tenant.businessId,
            conversationId: conversation.id,
            userId: actor.userId,
            kind: result.proposal.kind,
            payload: {
              ...result.proposal.payload,
              estimatedTotal: result.proposal.estimatedTotal,
            } as Prisma.InputJsonValue,
            expiresAt: new Date(Date.now() + PROPOSAL_TTL_MS),
          },
        })
      : null;
    const message = await tx.aiMessage.create({
      data: {
        businessId: actor.tenant.businessId,
        conversationId: conversation.id,
        role: "ASSISTANT",
        content: result.text,
        toolCalls: result.toolCalls as unknown as Prisma.InputJsonValue,
        engine: result.engine,
        proposalId: proposal?.id ?? null,
      },
      include: { proposal: true },
    });
    await tx.aiConversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } });
    return message;
  });

  return { conversation, question: { ...question, proposal: null }, answer };
}

async function ownProposal(actor: AssistantActor, id: string) {
  const proposal = await prisma.aiActionProposal.findFirst({
    where: { id, businessId: actor.tenant.businessId, userId: actor.userId },
  });
  if (!proposal) throw notFound("Proposal not found");
  return proposal;
}

/**
 * Carries out a proposal after the person presses Confirm. Their permission
 * is checked again now (it may have changed), the proposal is claimed so it
 * runs at most once, and it runs through the normal service.
 */
export async function confirmProposal(actor: AssistantActor, id: string) {
  const proposal = await ownProposal(actor, id);
  if (proposal.status !== "PROPOSED") throw conflict(`This proposal is already ${proposal.status.toLowerCase()}`);
  if (proposal.expiresAt < new Date()) {
    await prisma.aiActionProposal.update({ where: { id }, data: { status: "EXPIRED" } });
    throw conflict("This proposal has expired; ask again for fresh advice");
  }
  if (proposal.kind !== "PURCHASE_ORDER") throw conflict("Unknown proposal");
  if (!actor.tenant.permissions.includes("purchases.create"))
    throw forbidden("Creating a purchase order needs purchases.create");

  const claimed = await prisma.aiActionProposal.updateMany({
    where: { id, status: "PROPOSED" },
    data: { status: "CONFIRMED", decidedById: actor.userId, decidedAt: new Date() },
  });
  if (claimed.count === 0) throw conflict("This proposal was already decided");
  try {
    const input = reorderPurchaseOrderSchema.parse({
      supplierId: (proposal.payload as { supplierId: string }).supplierId,
      warehouseId: (proposal.payload as { warehouseId: string }).warehouseId,
      items: (
        proposal.payload as { items: Array<{ productId: string; quantity: number; unitCost: number }> }
      ).items.map((item) => ({ productId: item.productId, quantity: item.quantity, unitCost: item.unitCost })),
    });
    const order = await createReorderPurchaseOrder(actor, input, "assistant");
    await writeAudit({
      businessId: actor.tenant.businessId,
      userId: actor.userId,
      action: "ai.proposal_confirmed",
      entityType: "AiActionProposal",
      entityId: id,
      metadata: { kind: proposal.kind, purchaseOrderId: order.id, orderNumber: order.orderNumber },
      ipAddress: actor.ipAddress,
    });
    return prisma.aiActionProposal.update({ where: { id }, data: { resultRef: order.id } });
  } catch (error) {
    await prisma.aiActionProposal.update({
      where: { id },
      data: { status: "FAILED", error: error instanceof Error ? error.message.slice(0, 300) : "Failed" },
    });
    throw error;
  }
}

export async function rejectProposal(actor: AssistantActor, id: string) {
  const proposal = await ownProposal(actor, id);
  const changed = await prisma.aiActionProposal.updateMany({
    where: { id: proposal.id, status: "PROPOSED" },
    data: { status: "REJECTED", decidedById: actor.userId, decidedAt: new Date() },
  });
  if (changed.count === 0) throw conflict("This proposal was already decided");
  await writeAudit({
    businessId: actor.tenant.businessId,
    userId: actor.userId,
    action: "ai.proposal_rejected",
    entityType: "AiActionProposal",
    entityId: id,
    metadata: { kind: proposal.kind },
    ipAddress: actor.ipAddress,
  });
  return prisma.aiActionProposal.findUniqueOrThrow({ where: { id } });
}
