import type { CustomerGroupSummary } from "@daljir/types";
import { createCustomerGroupSchema, statementQuerySchema, updateCustomerGroupSchema } from "@daljir/validation";
import type { CustomerGroup } from "@prisma/client";
import type { Request, Response } from "express";
import { clientIp } from "../../../lib/business-setup.js";
import { badRequest, forbidden } from "../../../lib/errors.js";
import { sendData } from "../../../lib/response.js";
import * as service from "../application/crm-service.js";

function actor(req: Request): service.CrmActor {
  if (!req.tenant || !req.auth) throw forbidden();
  return { businessId: req.tenant.businessId, userId: req.auth.userId, ipAddress: clientIp(req.ip) };
}

function id(req: Request) {
  const value = req.params.id;
  if (typeof value !== "string" || !value) throw badRequest("Missing id");
  return value;
}

function groupDto(group: CustomerGroup & { _count: { customers: number } }): CustomerGroupSummary {
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    status: group.status,
    customerCount: group._count.customers,
  };
}

export async function customerStatement(req: Request, res: Response) {
  const period = statementQuerySchema.parse(req.query);
  return sendData(res, await service.customerStatement(actor(req), id(req), period));
}

export async function supplierStatement(req: Request, res: Response) {
  const period = statementQuerySchema.parse(req.query);
  return sendData(res, await service.supplierStatement(actor(req), id(req), period));
}

export async function listGroups(req: Request, res: Response) {
  const groups = await service.listGroups(actor(req), req.query.includeArchived === "true");
  return sendData(res, groups.map(groupDto));
}

export async function createGroup(req: Request, res: Response) {
  return sendData(res, groupDto(await service.createGroup(actor(req), createCustomerGroupSchema.parse(req.body))), 201);
}

export async function updateGroup(req: Request, res: Response) {
  return sendData(
    res,
    groupDto(await service.updateGroup(actor(req), id(req), updateCustomerGroupSchema.parse(req.body))),
  );
}
