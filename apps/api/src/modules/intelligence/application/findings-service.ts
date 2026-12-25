import { scanAnomalies } from "@daljir/database";
import type { FindingSummary } from "@daljir/types";
import type { Prisma } from "@prisma/client";
import { writeAudit } from "../../../lib/audit.js";
import { notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import type { TenantContext } from "../../../types/express.js";

function scopeWhere(tenant: TenantContext): Prisma.IntelligenceFindingWhereInput {
  // A branch manager sees findings about their branches only.
  return tenant.scope ? { branchId: { in: tenant.scope.branchIds } } : {};
}

export async function listFindings(
  tenant: TenantContext,
  query: { status?: "OPEN" | "DISMISSED" | "RESOLVED"; kind?: string; page: number; pageSize: number },
) {
  const where: Prisma.IntelligenceFindingWhereInput = {
    businessId: tenant.businessId,
    ...scopeWhere(tenant),
    ...(query.status ? { status: query.status } : {}),
    ...(query.kind ? { kind: query.kind } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.intelligenceFinding.findMany({
      where,
      orderBy: [{ day: "desc" }, { severity: "desc" }, { createdAt: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.intelligenceFinding.count({ where }),
  ]);
  const [branches, reviewers] = await Promise.all([
    prisma.branch.findMany({
      where: { businessId: tenant.businessId, id: { in: rows.flatMap((row) => (row.branchId ? [row.branchId] : [])) } },
      select: { id: true, name: true },
    }),
    prisma.user.findMany({
      where: { id: { in: rows.flatMap((row) => (row.reviewedById ? [row.reviewedById] : [])) } },
      select: { id: true, fullName: true },
    }),
  ]);
  const branchName = new Map(branches.map((row) => [row.id, row.name]));
  const reviewerName = new Map(reviewers.map((row) => [row.id, row.fullName]));
  const summaries: FindingSummary[] = rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    severity: row.severity,
    day: row.day.toISOString().slice(0, 10),
    branchId: row.branchId,
    branchName: row.branchId ? (branchName.get(row.branchId) ?? null) : null,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    metrics: row.metrics as Record<string, string | number | null>,
    status: row.status,
    note: row.note,
    reviewedByName: row.reviewedById ? (reviewerName.get(row.reviewedById) ?? null) : null,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
  return { rows: summaries, total };
}

export async function reviewFinding(
  tenant: TenantContext,
  userId: string,
  ipAddress: string | null,
  id: string,
  input: { status: "OPEN" | "DISMISSED" | "RESOLVED"; note?: string },
) {
  const finding = await prisma.intelligenceFinding.findFirst({
    where: { id, businessId: tenant.businessId, ...scopeWhere(tenant) },
  });
  if (!finding) throw notFound("Finding not found");
  await prisma.intelligenceFinding.update({
    where: { id: finding.id },
    data: {
      status: input.status,
      note: input.note ?? finding.note,
      reviewedById: input.status === "OPEN" ? null : userId,
      reviewedAt: input.status === "OPEN" ? null : new Date(),
    },
  });
  await writeAudit({
    businessId: tenant.businessId,
    userId,
    action: `intelligence.finding_${input.status.toLowerCase()}`,
    entityType: "IntelligenceFinding",
    entityId: finding.id,
    metadata: { kind: finding.kind, day: finding.day.toISOString().slice(0, 10), note: input.note ?? null },
    before: { status: finding.status },
    after: { status: input.status },
    ipAddress,
  });
}

/** Runs the scan now for this business (the worker also runs it every few hours). */
export function scanNow(tenant: TenantContext) {
  return scanAnomalies(prisma, tenant.businessId, { lookbackDays: 2 });
}
