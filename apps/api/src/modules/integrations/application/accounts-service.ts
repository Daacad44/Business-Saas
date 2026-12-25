import {
  createIntegrationAccountSchema,
  type CreateIntegrationAccountInput,
  type UpdateIntegrationAccountInput,
} from "@daljir/validation";
import { decryptSecret, encryptSecret, randomToken } from "@daljir/database";
import type { IntegrationAccount, Prisma } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { badRequest, conflict, notFound } from "../../../lib/errors.js";
import { integrationKey } from "../../../lib/integrations.js";
import { prisma } from "../../../lib/prisma.js";

export type IntegrationActor = { businessId: string; userId: string; ipAddress: string | null };

const KIND = {
  WAAFIPAY: "PAYMENT",
  SANDBOX_PAYMENTS: "PAYMENT",
  WHATSAPP_CLOUD: "MESSAGING",
  SMS_HTTP: "MESSAGING",
} as const;

export function listAccounts(actor: IntegrationActor) {
  return prisma.integrationAccount.findMany({
    where: { businessId: actor.businessId },
    orderBy: [{ kind: "asc" }, { createdAt: "asc" }],
  });
}

export async function getAccount(actor: IntegrationActor, id: string) {
  const account = await prisma.integrationAccount.findFirst({ where: { id, businessId: actor.businessId } });
  if (!account) throw notFound("Integration not found");
  return account;
}

/** The names of the secrets that are set, never their values. */
export function secretNames(account: IntegrationAccount) {
  try {
    return Object.keys(decryptSecret<Record<string, string>>(integrationKey(), account.secretCiphertext));
  } catch {
    return [];
  }
}

export async function createAccount(actor: IntegrationActor, input: CreateIntegrationAccountInput) {
  const key = integrationKey();
  const exists = await prisma.integrationAccount.findUnique({
    where: { businessId_provider: { businessId: actor.businessId, provider: input.provider } },
  });
  if (exists) throw conflict("This provider is already connected; edit it instead");
  const account = await prisma.integrationAccount.create({
    data: {
      businessId: actor.businessId,
      kind: KIND[input.provider],
      provider: input.provider,
      name: input.name,
      config: input.config as Prisma.InputJsonValue,
      secretCiphertext: encryptSecret(key, input.secrets),
      callbackToken: randomToken(24),
      createdById: actor.userId,
    },
  });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "integration.connect",
    entityType: "IntegrationAccount",
    entityId: account.id,
    metadata: { provider: account.provider, name: account.name },
    ipAddress: actor.ipAddress,
  });
  return account;
}

/** Updates settings or secrets; the result is checked against the provider's shape before saving. */
export async function updateAccount(actor: IntegrationActor, id: string, input: UpdateIntegrationAccountInput) {
  const key = integrationKey();
  const account = await getAccount(actor, id);
  const currentSecrets = decryptSecret<Record<string, string>>(key, account.secretCiphertext);
  const merged = createIntegrationAccountSchema.safeParse({
    provider: account.provider,
    name: input.name ?? account.name,
    config: input.config ?? account.config,
    secrets: input.secrets ? { ...currentSecrets, ...input.secrets } : currentSecrets,
  });
  if (!merged.success) throw badRequest("These settings are not valid for this provider", merged.error.flatten());
  const updated = await prisma.integrationAccount.update({
    where: { id: account.id },
    data: {
      name: merged.data.name,
      status: input.status,
      config: merged.data.config as Prisma.InputJsonValue,
      ...(input.secrets ? { secretCiphertext: encryptSecret(key, merged.data.secrets) } : {}),
      ...(input.secrets || input.config ? { lastError: null } : {}),
    },
  });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action:
      input.status && input.status !== account.status
        ? `integration.${input.status.toLowerCase()}`
        : "integration.update",
    entityType: "IntegrationAccount",
    entityId: account.id,
    metadata: {
      provider: account.provider,
      changed: Object.keys(input),
      ...(input.secrets ? { secretsChanged: Object.keys(input.secrets) } : {}),
    },
    ipAddress: actor.ipAddress,
  });
  return updated;
}

export async function deleteAccount(actor: IntegrationActor, id: string) {
  const account = await getAccount(actor, id);
  const used = await prisma.paymentRequest.count({ where: { accountId: account.id } });
  if (used > 0) throw conflict("This account has payment requests; disable it instead of removing it");
  await prisma.integrationAccount.delete({ where: { id: account.id } });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "integration.disconnect",
    entityType: "IntegrationAccount",
    entityId: account.id,
    metadata: { provider: account.provider },
    ipAddress: actor.ipAddress,
  });
}

export function recordCheck(id: string, error: string | null) {
  return prisma.integrationAccount.update({
    where: { id },
    data: { lastCheckedAt: new Date(), lastError: error },
  });
}
