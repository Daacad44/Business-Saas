import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";
import { requestContext } from "./request-context.js";

type AuditInput = {
  businessId?: string | null;
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null;
  /** State before/after a change. Pass only the fields that matter; never a password, token or secret. */
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
};

export async function writeAudit(input: AuditInput, client: Prisma.TransactionClient | typeof prisma = prisma) {
  await client.auditLog.create({
    data: {
      businessId: input.businessId ?? null,
      userId: input.userId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      metadata: withApiKey(input.metadata),
      ipAddress: input.ipAddress ?? null,
      userAgent: requestContext()?.userAgent ?? null,
      correlationId: requestContext()?.correlationId ?? null,
      beforeState: input.before,
      afterState: input.after,
    },
  });
}

/** Notes the API key on entries written during an external API request. */
function withApiKey(metadata: Prisma.InputJsonValue | undefined): Prisma.InputJsonValue {
  const apiKeyId = requestContext()?.apiKeyId;
  if (!apiKeyId) return metadata ?? {};
  const base = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : {};
  return { ...base, via: "api_key", apiKeyId };
}
