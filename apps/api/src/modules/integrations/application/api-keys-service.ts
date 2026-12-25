import { randomToken, sha256Hex } from "@daljir/database";
import type { PermissionKey } from "@daljir/types";
import type { CreateApiKeyInput } from "@daljir/validation";
import type { Prisma } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { conflict, forbidden, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import type { IntegrationActor } from "./accounts-service.js";

const MAX_KEYS = 20;

export const apiKeyInclude = { createdBy: { select: { fullName: true } } } satisfies Prisma.ApiKeyInclude;
export type ApiKeyRow = Prisma.ApiKeyGetPayload<{ include: typeof apiKeyInclude }>;

export function listKeys(actor: IntegrationActor) {
  return prisma.apiKey.findMany({
    where: { businessId: actor.businessId },
    include: apiKeyInclude,
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Creates a key. It is shown once; only its SHA-256 is stored. A key never
 * carries a permission its creator does not hold.
 */
export async function createKey(actor: IntegrationActor & { permissions: PermissionKey[] }, input: CreateApiKeyInput) {
  const missing = input.scopes.filter((scope) => !actor.permissions.includes(scope));
  if (missing.length) throw forbidden(`You cannot give a key permissions you do not have: ${missing.join(", ")}`);
  const active = await prisma.apiKey.count({ where: { businessId: actor.businessId, revokedAt: null } });
  if (active >= MAX_KEYS) throw conflict(`A business can have at most ${MAX_KEYS} active API keys`);

  const prefix = randomToken(6).replace(/[-_]/g, "x").slice(0, 8);
  const secret = randomToken(32);
  const key = `dj_${prefix}_${secret}`;
  const row = await prisma.apiKey.create({
    data: {
      businessId: actor.businessId,
      name: input.name,
      prefix,
      keyHash: sha256Hex(key),
      scopes: [...new Set(input.scopes)],
      expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86_400_000) : null,
      createdById: actor.userId,
    },
    include: apiKeyInclude,
  });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "api_key.create",
    entityType: "ApiKey",
    entityId: row.id,
    metadata: { name: row.name, prefix, scopes: row.scopes, expiresAt: row.expiresAt?.toISOString() ?? null },
    ipAddress: actor.ipAddress,
  });
  return { row, key };
}

export async function revokeKey(actor: IntegrationActor, id: string) {
  const row = await prisma.apiKey.findFirst({ where: { id, businessId: actor.businessId } });
  if (!row) throw notFound("API key not found");
  if (row.revokedAt) throw conflict("This key is already revoked");
  const updated = await prisma.apiKey.update({
    where: { id: row.id },
    data: { revokedAt: new Date() },
    include: apiKeyInclude,
  });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "api_key.revoke",
    entityType: "ApiKey",
    entityId: row.id,
    metadata: { name: row.name, prefix: row.prefix },
    ipAddress: actor.ipAddress,
  });
  return updated;
}
