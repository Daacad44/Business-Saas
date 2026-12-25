import type { NextFunction, Request, Response } from "express";
import { AppError } from "./errors.js";
import { requestContext } from "./request-context.js";

/**
 * Where a member may work. `null` means everywhere: owners, admins, and any
 * employee with no branch or warehouse assignment.
 *
 * - A branch assignment gives that branch and all of its warehouses.
 * - A warehouse assignment gives that warehouse and lets the employee record
 *   sales for its branch.
 */
export type AccessScope = { branchIds: string[]; warehouseIds: string[] } | null;

type AssignmentRow = {
  branchId: string | null;
  warehouseId: string | null;
  branch: { warehouses: Array<{ id: string }> } | null;
  warehouse: { branchId: string } | null;
};

export function scopeFromAssignments(unrestricted: boolean, assignments: AssignmentRow[] | undefined): AccessScope {
  if (unrestricted || !assignments || assignments.length === 0) return null;
  const branchIds = new Set<string>();
  const warehouseIds = new Set<string>();
  for (const row of assignments) {
    if (row.branchId) {
      branchIds.add(row.branchId);
      for (const warehouse of row.branch?.warehouses ?? []) warehouseIds.add(warehouse.id);
    }
    if (row.warehouseId) {
      warehouseIds.add(row.warehouseId);
      if (row.warehouse) branchIds.add(row.warehouse.branchId);
    }
  }
  return { branchIds: [...branchIds], warehouseIds: [...warehouseIds] };
}

/** The scope of the member making this request; `null` outside a request (worker, scripts). */
export function currentScope(): AccessScope {
  return requestContext()?.scope ?? null;
}

function outOfScope(what: "branch" | "warehouse") {
  return new AppError(403, "OUT_OF_SCOPE", `You are not assigned to this ${what}`);
}

export function assertBranchAccess(branchId: string, scope: AccessScope = currentScope()) {
  if (scope && !scope.branchIds.includes(branchId)) throw outOfScope("branch");
}

export function assertWarehouseAccess(warehouseId: string, scope: AccessScope = currentScope()) {
  if (scope && !scope.warehouseIds.includes(warehouseId)) throw outOfScope("warehouse");
}

/**
 * The branches a report may cover. A requested branch must be in scope; with
 * none requested, a scoped member gets their own branches and everyone else
 * gets no filter (`undefined`).
 */
export function reportBranches(req: Request, requested?: string): string[] | undefined {
  const scope = req.tenant?.scope ?? null;
  if (requested) {
    assertBranchAccess(requested, scope);
    return [requested];
  }
  return scope?.branchIds;
}

export function reportWarehouses(req: Request, requested?: string): string[] | undefined {
  const scope = req.tenant?.scope ?? null;
  if (requested) {
    assertWarehouseAccess(requested, scope);
    return [requested];
  }
  return scope?.warehouseIds;
}

/** For business-wide data (receivables, payables, the ledger): not for members limited to some branches. */
export function requireUnscoped(req: Request, _res: Response, next: NextFunction) {
  next(
    req.tenant?.scope
      ? new AppError(403, "BRANCH_SCOPED", "This covers the whole business; you are assigned to specific branches")
      : undefined,
  );
}
