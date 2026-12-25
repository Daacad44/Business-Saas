import type { ActivityQuery, EmployeeAssignmentsInput, UpdateEmployeeInput } from "@daljir/validation";
import type { Prisma } from "@prisma/client";
import { startOfDayInTimezone } from "@daljir/automation";
import { writeAudit } from "../../../lib/audit.js";
import { badRequest, conflict, forbidden, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";

export type EmployeeActor = { businessId: string; userId: string; ipAddress: string | null };

const employeeInclude = {
  membership: {
    include: {
      user: { select: { id: true, email: true, fullName: true, phone: true, lastLoginAt: true } },
      role: {
        select: {
          id: true,
          name: true,
          slug: true,
          permissions: { select: { permission: { select: { key: true } } } },
        },
      },
    },
  },
  assignments: {
    include: {
      branch: { select: { id: true, name: true } },
      warehouse: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.EmployeeInclude;

export type EmployeeRow = Prisma.EmployeeGetPayload<{ include: typeof employeeInclude }>;

/** Owners, admins and anyone who manages settings always work everywhere. */
export function isUnrestricted(role: EmployeeRow["membership"]["role"]) {
  return (
    role.slug === "owner" ||
    role.slug === "admin" ||
    role.permissions.some((row) => row.permission.key === "settings.manage")
  );
}

/** The next EMP-0001 style code; call inside the transaction that creates the employee. */
async function nextEmployeeCode(tx: Prisma.TransactionClient, businessId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`seq:EMP:${businessId}`}))`;
  const codes = await tx.employee.findMany({ where: { businessId }, select: { employeeCode: true } });
  const last = codes.reduce((max, row) => Math.max(max, Number(row.employeeCode.replace(/\D/g, "")) || 0), 0);
  return `EMP-${String(last + 1).padStart(4, "0")}`;
}

/** Gives a new membership its employee record. Used when someone joins a business. */
export async function addEmployeeRecord(
  tx: Prisma.TransactionClient,
  membership: { id: string; businessId: string; status?: "ACTIVE" | "DISABLED"; createdAt?: Date },
) {
  return tx.employee.create({
    data: {
      businessId: membership.businessId,
      membershipId: membership.id,
      employeeCode: await nextEmployeeCode(tx, membership.businessId),
      hireDate: membership.createdAt ?? new Date(),
      employmentStatus: membership.status === "DISABLED" ? "SUSPENDED" : "ACTIVE",
    },
  });
}

/** Repairs any membership that has no employee record (for example one made before Phase 7). */
export async function ensureEmployees(businessId: string) {
  const missing = await prisma.membership.findMany({
    where: { businessId, employee: null },
    select: { id: true, businessId: true, status: true, createdAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (missing.length === 0) return;
  await prisma.$transaction(async (tx) => {
    for (const membership of missing) {
      const exists = await tx.employee.findUnique({ where: { membershipId: membership.id }, select: { id: true } });
      if (!exists) await addEmployeeRecord(tx, membership);
    }
  });
}

export async function listEmployees(actor: EmployeeActor) {
  await ensureEmployees(actor.businessId);
  return prisma.employee.findMany({
    where: { businessId: actor.businessId },
    include: employeeInclude,
    orderBy: { employeeCode: "asc" },
  });
}

export async function getEmployee(actor: EmployeeActor, id: string) {
  const employee = await prisma.employee.findFirst({
    where: { id, businessId: actor.businessId },
    include: employeeInclude,
  });
  if (!employee) throw notFound("Employee not found");
  return employee;
}

function snapshot(employee: EmployeeRow) {
  return {
    jobTitle: employee.jobTitle,
    department: employee.department,
    phone: employee.phone,
    hireDate: employee.hireDate?.toISOString().slice(0, 10) ?? null,
    employmentStatus: employee.employmentStatus,
    roleId: employee.membership.roleId,
    membershipStatus: employee.membership.status,
  };
}

/**
 * Updates the profile, role and employment status. Suspending or ending
 * someone's employment also stops their access to the business; making them
 * active or on leave restores it.
 */
export async function updateEmployee(actor: EmployeeActor, id: string, input: UpdateEmployeeInput) {
  const employee = await getEmployee(actor, id);
  const isOwner = employee.membership.role.slug === "owner";
  const self = employee.membership.userId === actor.userId;

  if (input.roleId && input.roleId !== employee.membership.roleId) {
    if (isOwner) throw forbidden("The owner's role cannot be changed");
    if (self) throw forbidden("You cannot change your own role");
    const role = await prisma.role.findFirst({ where: { id: input.roleId, businessId: actor.businessId } });
    if (!role) throw notFound("Role not found");
    if (role.slug === "owner") throw forbidden("Cannot assign the owner role");
  }
  const status = input.employmentStatus;
  const losesAccess = status === "SUSPENDED" || status === "TERMINATED";
  if (status && status !== employee.employmentStatus) {
    if (isOwner && losesAccess) throw forbidden("The owner cannot be suspended or removed");
    if (self && losesAccess) throw badRequest("You cannot suspend or end your own employment");
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (status && status !== employee.employmentStatus) {
      await tx.membership.update({
        where: { id: employee.membershipId },
        data: { status: losesAccess ? "DISABLED" : "ACTIVE" },
      });
    }
    if (input.roleId && input.roleId !== employee.membership.roleId) {
      await tx.membership.update({ where: { id: employee.membershipId }, data: { roleId: input.roleId } });
    }
    const row = await tx.employee.update({
      where: { id: employee.id },
      data: {
        jobTitle: input.jobTitle,
        department: input.department,
        phone: input.phone,
        notes: input.notes,
        hireDate: input.hireDate === undefined ? undefined : input.hireDate ? new Date(input.hireDate) : null,
        employmentStatus: status,
        ...(status && status !== employee.employmentStatus
          ? { endedAt: status === "TERMINATED" ? new Date() : null }
          : {}),
      },
      include: employeeInclude,
    });
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: status && status !== employee.employmentStatus ? `employee.${status.toLowerCase()}` : "employee.update",
        entityType: "Employee",
        entityId: employee.id,
        metadata: { employeeCode: employee.employeeCode, name: employee.membership.user.fullName },
        ipAddress: actor.ipAddress,
        before: snapshot(employee),
        after: snapshot(row),
      },
      tx,
    );
    return row;
  });
  return updated;
}

/** Replaces where an employee works. No assignments means everywhere. */
export async function setAssignments(actor: EmployeeActor, id: string, input: EmployeeAssignmentsInput) {
  const employee = await getEmployee(actor, id);
  const branchIds = [...new Set(input.branchIds)];
  const warehouseIds = [...new Set(input.warehouseIds)];
  if (isUnrestricted(employee.membership.role) && (branchIds.length || warehouseIds.length)) {
    throw conflict("Owners and admins work in every branch; change their role first");
  }
  const [branches, warehouses] = await Promise.all([
    prisma.branch.findMany({ where: { businessId: actor.businessId, id: { in: branchIds } }, select: { id: true } }),
    prisma.warehouse.findMany({
      where: { businessId: actor.businessId, id: { in: warehouseIds } },
      select: { id: true },
    }),
  ]);
  if (branches.length !== branchIds.length) throw notFound("Branch not found");
  if (warehouses.length !== warehouseIds.length) throw notFound("Warehouse not found");

  return prisma.$transaction(async (tx) => {
    await tx.employeeAssignment.deleteMany({ where: { employeeId: employee.id } });
    await tx.employeeAssignment.createMany({
      data: [
        ...branchIds.map((branchId) => ({ businessId: actor.businessId, employeeId: employee.id, branchId })),
        ...warehouseIds.map((warehouseId) => ({ businessId: actor.businessId, employeeId: employee.id, warehouseId })),
      ],
    });
    await writeAudit(
      {
        businessId: actor.businessId,
        userId: actor.userId,
        action: "employee.assignments",
        entityType: "Employee",
        entityId: employee.id,
        metadata: { employeeCode: employee.employeeCode, name: employee.membership.user.fullName },
        ipAddress: actor.ipAddress,
        before: {
          branchIds: employee.assignments.flatMap((row) => (row.branchId ? [row.branchId] : [])),
          warehouseIds: employee.assignments.flatMap((row) => (row.warehouseId ? [row.warehouseId] : [])),
        },
        after: { branchIds, warehouseIds },
      },
      tx,
    );
    return tx.employee.findUniqueOrThrow({ where: { id: employee.id }, include: employeeInclude });
  });
}

// ---- Activity ----

const activityInclude = { user: { select: { fullName: true } } } satisfies Prisma.AuditLogInclude;

async function activityWhere(businessId: string, query: ActivityQuery): Promise<Prisma.AuditLogWhereInput> {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
  const dayStart = (value: string) => startOfDayInTimezone(new Date(`${value}T12:00:00Z`), business.timezone);
  const createdAt: Prisma.DateTimeFilter = {};
  if (query.from) createdAt.gte = dayStart(query.from);
  if (query.to) createdAt.lt = new Date(dayStart(query.to).getTime() + 86_400_000);
  return {
    businessId,
    ...(query.userId ? { userId: query.userId } : {}),
    ...(query.action ? { action: { startsWith: query.action } } : {}),
    ...(query.entityType ? { entityType: query.entityType } : {}),
    ...(query.from || query.to ? { createdAt } : {}),
  };
}

export async function listActivity(actor: EmployeeActor, query: ActivityQuery) {
  const where = await activityWhere(actor.businessId, query);
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      include: activityInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.auditLog.count({ where }),
  ]);
  return { rows, total };
}

export async function activityFilters(actor: EmployeeActor) {
  const [actions, entities] = await Promise.all([
    prisma.auditLog.findMany({
      where: { businessId: actor.businessId },
      distinct: ["action"],
      select: { action: true },
      orderBy: { action: "asc" },
    }),
    prisma.auditLog.findMany({
      where: { businessId: actor.businessId },
      distinct: ["entityType"],
      select: { entityType: true },
      orderBy: { entityType: "asc" },
    }),
  ]);
  return { actions: actions.map((row) => row.action), entityTypes: entities.map((row) => row.entityType) };
}

/** What one employee did in this business. */
export async function employeeActivity(actor: EmployeeActor, id: string, query: ActivityQuery) {
  const employee = await getEmployee(actor, id);
  return listActivity(actor, { ...query, userId: employee.membership.userId });
}

export type ActivityRow = Prisma.AuditLogGetPayload<{ include: typeof activityInclude }>;
