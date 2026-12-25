import type { AccountStatement } from "@daljir/types";
import type { CreateCustomerGroupInput, UpdateCustomerGroupInput } from "@daljir/validation";
import { Prisma } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { conflict, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { balanceOf, buildStatement, statementPeriod, type StatementEntry } from "../domain/statement.js";
import * as repo from "../infrastructure/statement-repository.js";

export type CrmActor = { businessId: string; userId: string; ipAddress: string | null };

const money = (value: Prisma.Decimal) => value.toFixed(2);

async function statement(
  actor: CrmActor,
  party: AccountStatement["party"],
  load: (end: Date) => Promise<StatementEntry[]>,
  period: { from?: string; to?: string },
): Promise<AccountStatement> {
  const business = await prisma.business.findUniqueOrThrow({
    where: { id: actor.businessId },
    select: { name: true, currency: true, timezone: true },
  });
  const { from, to, start, end } = statementPeriod({ ...period, timeZone: business.timezone });
  const entries = await load(end);
  const before = entries.filter((entry) => entry.date < start);
  const within = entries.filter((entry) => entry.date >= start);
  const built = buildStatement(balanceOf(before), within);
  return {
    party,
    business: { name: business.name, currency: business.currency },
    from,
    to,
    openingBalance: money(built.openingBalance),
    totalDebit: money(built.totalDebit),
    totalCredit: money(built.totalCredit),
    closingBalance: money(built.closingBalance),
    lines: built.lines.map((line) => ({
      date: line.date.toISOString(),
      type: line.type,
      reference: line.reference,
      description: line.description,
      debit: money(line.debit),
      credit: money(line.credit),
      balance: money(line.balance),
    })),
  };
}

export async function customerStatement(actor: CrmActor, customerId: string, period: { from?: string; to?: string }) {
  const party = await repo.findCustomerParty(actor.businessId, customerId);
  return statement(actor, party, (end) => repo.customerEntries(actor.businessId, customerId, end), period);
}

export async function supplierStatement(actor: CrmActor, supplierId: string, period: { from?: string; to?: string }) {
  const party = await repo.findSupplierParty(actor.businessId, supplierId);
  return statement(actor, party, (end) => repo.supplierEntries(actor.businessId, supplierId, end), period);
}

// ---------------------------------------------------------- customer groups

export async function listGroups(actor: CrmActor, includeArchived: boolean) {
  const groups = await prisma.customerGroup.findMany({
    where: { businessId: actor.businessId, ...(includeArchived ? {} : { status: "ACTIVE" }) },
    include: { _count: { select: { customers: true } } },
    orderBy: [{ status: "asc" }, { name: "asc" }],
  });
  return groups;
}

async function assertNameFree(businessId: string, name: string, exceptId?: string) {
  const taken = await prisma.customerGroup.findFirst({
    where: { businessId, name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
  });
  if (taken) throw conflict(`A customer group called ${name} already exists`);
}

export async function createGroup(actor: CrmActor, input: CreateCustomerGroupInput) {
  await assertNameFree(actor.businessId, input.name);
  const group = await prisma.customerGroup.create({
    data: { businessId: actor.businessId, name: input.name, description: input.description ?? null },
    include: { _count: { select: { customers: true } } },
  });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "customer_group.create",
    entityType: "CustomerGroup",
    entityId: group.id,
    ipAddress: actor.ipAddress,
  });
  return group;
}

export async function updateGroup(actor: CrmActor, id: string, input: UpdateCustomerGroupInput) {
  const group = await prisma.customerGroup.findFirst({ where: { id, businessId: actor.businessId } });
  if (!group) throw notFound("Customer group not found");
  if (input.name && input.name !== group.name) await assertNameFree(actor.businessId, input.name, group.id);
  const updated = await prisma.customerGroup.update({
    where: { id: group.id },
    data: { name: input.name, description: input.description, status: input.status },
    include: { _count: { select: { customers: true } } },
  });
  await writeAudit({
    businessId: actor.businessId,
    userId: actor.userId,
    action: "customer_group.update",
    entityType: "CustomerGroup",
    entityId: group.id,
    metadata: { ...input },
    ipAddress: actor.ipAddress,
  });
  return updated;
}
