import type { ActivityEntry, EmployeeSummary } from "@daljir/types";
import { activityQuerySchema, employeeAssignmentsSchema, updateEmployeeSchema } from "@daljir/validation";
import type { Request, Response } from "express";
import { clientIp } from "../../../lib/business-setup.js";
import { badRequest, forbidden } from "../../../lib/errors.js";
import { sendData } from "../../../lib/response.js";
import * as service from "../application/employee-service.js";

function actor(req: Request): service.EmployeeActor {
  if (!req.tenant || !req.auth) throw forbidden();
  return { businessId: req.tenant.businessId, userId: req.auth.userId, ipAddress: clientIp(req.ip) };
}

function id(req: Request) {
  const value = req.params.id;
  if (typeof value !== "string" || !value) throw badRequest("Missing id");
  return value;
}

export function employeeDto(row: service.EmployeeRow): EmployeeSummary {
  const { membership } = row;
  return {
    id: row.id,
    membershipId: row.membershipId,
    userId: membership.userId,
    employeeCode: row.employeeCode,
    fullName: membership.user.fullName,
    email: membership.user.email,
    phone: row.phone ?? membership.user.phone,
    jobTitle: row.jobTitle,
    department: row.department,
    hireDate: row.hireDate?.toISOString().slice(0, 10) ?? null,
    employmentStatus: row.employmentStatus,
    endedAt: row.endedAt?.toISOString() ?? null,
    notes: row.notes,
    role: { id: membership.role.id, name: membership.role.name, slug: membership.role.slug },
    membershipStatus: membership.status,
    lastLoginAt: membership.user.lastLoginAt?.toISOString() ?? null,
    unrestricted: service.isUnrestricted(membership.role),
    branches: row.assignments.flatMap((item) => (item.branch ? [item.branch] : [])),
    warehouses: row.assignments.flatMap((item) => (item.warehouse ? [item.warehouse] : [])),
  };
}

export function activityDto(row: service.ActivityRow): ActivityEntry {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    userId: row.userId,
    userName: row.user?.fullName ?? null,
    ipAddress: row.ipAddress,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    hasChanges: row.beforeState !== null || row.afterState !== null,
    beforeState: row.beforeState,
    afterState: row.afterState,
  };
}

function page(
  res: Response,
  result: { rows: service.ActivityRow[]; total: number },
  query: { page: number; pageSize: number },
) {
  return sendData(res, result.rows.map(activityDto), 200, {
    page: query.page,
    pageSize: query.pageSize,
    total: result.total,
    totalPages: Math.ceil(result.total / query.pageSize),
  });
}

export async function list(req: Request, res: Response) {
  return sendData(res, (await service.listEmployees(actor(req))).map(employeeDto));
}

export async function get(req: Request, res: Response) {
  return sendData(res, employeeDto(await service.getEmployee(actor(req), id(req))));
}

export async function update(req: Request, res: Response) {
  return sendData(
    res,
    employeeDto(await service.updateEmployee(actor(req), id(req), updateEmployeeSchema.parse(req.body))),
  );
}

export async function assignments(req: Request, res: Response) {
  const input = employeeAssignmentsSchema.parse(req.body);
  return sendData(res, employeeDto(await service.setAssignments(actor(req), id(req), input)));
}

export async function employeeActivity(req: Request, res: Response) {
  const query = activityQuerySchema.parse(req.query);
  return page(res, await service.employeeActivity(actor(req), id(req), query), query);
}

export async function activity(req: Request, res: Response) {
  const query = activityQuerySchema.parse(req.query);
  return page(res, await service.listActivity(actor(req), query), query);
}

export async function activityFilters(req: Request, res: Response) {
  return sendData(res, await service.activityFilters(actor(req)));
}
