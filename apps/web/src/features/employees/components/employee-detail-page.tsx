"use client";

import type { EmployeeSummary, EmploymentStatus } from "@daljir/types";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorState } from "@/components/ui/error-state";
import { SelectField, TextareaField, TextField } from "@/components/ui/form-field";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import {
  useBranchOptions,
  useEmployee,
  useEmployeeActivity,
  useRoles,
  useSetAssignments,
  useUpdateEmployee,
  useWarehouseOptions,
} from "../hooks";
import { ActivityTable } from "./activity-table";
import { STATUSES, StatusBadge } from "./employees-page";

function ProfileForm({ employee, canManage }: { employee: EmployeeSummary; canManage: boolean }) {
  const t = useTranslations("employees");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const update = useUpdateEmployee();
  const roles = useRoles(canManage);
  const [jobTitle, setJobTitle] = React.useState(employee.jobTitle ?? "");
  const [department, setDepartment] = React.useState(employee.department ?? "");
  const [phone, setPhone] = React.useState(employee.phone ?? "");
  const [hireDate, setHireDate] = React.useState(employee.hireDate ?? "");
  const [notes, setNotes] = React.useState(employee.notes ?? "");
  const [roleId, setRoleId] = React.useState(employee.role.id);
  const [error, setError] = React.useState<string>();
  const isOwner = employee.role.slug === "owner";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(undefined);
    try {
      await update.mutateAsync({
        id: employee.id,
        jobTitle,
        department,
        phone,
        hireDate: hireDate || null,
        notes,
        ...(roleId !== employee.role.id ? { roleId } : {}),
      });
      toast({ title: t("saved"), variant: "success" });
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <form className="space-y-4 rounded-3xl border border-line bg-paper p-5" onSubmit={submit}>
      <h2 className="font-display text-2xl">{t("profile")}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t("jobTitle")}
          value={jobTitle}
          disabled={!canManage}
          onChange={(e) => setJobTitle(e.target.value)}
        />
        <TextField
          label={t("department")}
          value={department}
          disabled={!canManage}
          onChange={(e) => setDepartment(e.target.value)}
        />
        <TextField
          label={t("phone")}
          type="tel"
          value={phone}
          disabled={!canManage}
          onChange={(e) => setPhone(e.target.value)}
        />
        <TextField
          label={t("hireDate")}
          type="date"
          value={hireDate}
          disabled={!canManage}
          onChange={(e) => setHireDate(e.target.value)}
        />
        <SelectField
          label={t("role")}
          value={roleId}
          disabled={!canManage || isOwner}
          onChange={(e) => setRoleId(e.target.value)}
        >
          {(roles.data ?? [employee.role])
            .filter((role) => role.slug !== "owner" || role.id === employee.role.id)
            .map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
        </SelectField>
      </div>
      <TextareaField
        label={t("notes")}
        value={notes}
        disabled={!canManage}
        onChange={(e) => setNotes(e.target.value)}
      />
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
      {canManage ? (
        <Button type="submit" disabled={update.isPending}>
          {tc("save")}
        </Button>
      ) : null}
    </form>
  );
}

function StatusPanel({ employee, canManage }: { employee: EmployeeSummary; canManage: boolean }) {
  const t = useTranslations("employees");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const update = useUpdateEmployee();
  const [target, setTarget] = React.useState<EmploymentStatus | null>(null);
  const isOwner = employee.role.slug === "owner";

  async function confirm() {
    if (!target) return;
    try {
      await update.mutateAsync({ id: employee.id, employmentStatus: target });
      toast({ title: t("statusChanged"), variant: "success" });
      setTarget(null);
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const losesAccess = target === "SUSPENDED" || target === "TERMINATED";
  return (
    <section className="space-y-3 rounded-3xl border border-line bg-paper p-5">
      <h2 className="font-display text-2xl">{t("employment")}</h2>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <StatusBadge status={employee.employmentStatus} />
        <span className="text-muted">{employee.membershipStatus === "ACTIVE" ? t("hasAccess") : t("noAccess")}</span>
        {employee.endedAt ? (
          <span className="text-muted">{t("endedOn", { date: formatDateTime(employee.endedAt) })}</span>
        ) : null}
      </div>
      {canManage && !isOwner ? (
        <div className="flex flex-wrap gap-2">
          {STATUSES.filter((status) => status !== employee.employmentStatus).map((status) => (
            <Button key={status} size="sm" variant="secondary" onClick={() => setTarget(status)}>
              {t(`setStatus.${status}`)}
            </Button>
          ))}
        </div>
      ) : null}
      <ConfirmDialog
        open={target !== null}
        onClose={() => setTarget(null)}
        onConfirm={confirm}
        pending={update.isPending}
        destructive={losesAccess}
        title={target ? t("confirmStatus", { name: employee.fullName, status: t(`status.${target}`) }) : ""}
        description={losesAccess ? t("losesAccess") : t("keepsAccess")}
        confirmLabel={target ? t(`setStatus.${target}`) : undefined}
      />
    </section>
  );
}

function AssignmentsPanel({ employee, canManage }: { employee: EmployeeSummary; canManage: boolean }) {
  const t = useTranslations("employees");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const branches = useBranchOptions();
  const warehouses = useWarehouseOptions();
  const save = useSetAssignments();
  const [branchIds, setBranchIds] = React.useState(() => employee.branches.map((row) => row.id));
  const [warehouseIds, setWarehouseIds] = React.useState(() => employee.warehouses.map((row) => row.id));

  if (employee.unrestricted) {
    return (
      <section className="space-y-2 rounded-3xl border border-line bg-paper p-5">
        <h2 className="font-display text-2xl">{t("worksAt")}</h2>
        <p className="text-sm text-muted">{t("unrestrictedNote")}</p>
      </section>
    );
  }

  const toggle = (list: string[], set: (next: string[]) => void, id: string, on: boolean) =>
    set(on ? [...list, id] : list.filter((value) => value !== id));

  async function submit() {
    try {
      await save.mutateAsync({ id: employee.id, branchIds, warehouseIds });
      toast({ title: t("assignmentsSaved"), variant: "success" });
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  return (
    <section className="space-y-4 rounded-3xl border border-line bg-paper p-5">
      <div>
        <h2 className="font-display text-2xl">{t("worksAt")}</h2>
        <p className="mt-1 text-sm text-muted">{t("assignmentsHelp")}</p>
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        <fieldset>
          <legend className="text-sm font-medium">{t("branches")}</legend>
          <div className="mt-2 space-y-2">
            {(branches.data ?? []).map((branch) => (
              <label key={branch.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!canManage}
                  checked={branchIds.includes(branch.id)}
                  onChange={(e) => toggle(branchIds, setBranchIds, branch.id, e.target.checked)}
                />
                {branch.name}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-sm font-medium">{t("warehouses")}</legend>
          <div className="mt-2 space-y-2">
            {(warehouses.data ?? []).map((warehouse) => (
              <label key={warehouse.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!canManage || branchIds.includes(warehouse.branchId)}
                  checked={warehouseIds.includes(warehouse.id) || branchIds.includes(warehouse.branchId)}
                  onChange={(e) => toggle(warehouseIds, setWarehouseIds, warehouse.id, e.target.checked)}
                />
                {warehouse.name}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <p className="text-sm">{branchIds.length || warehouseIds.length ? t("limitedNote") : t("everywhereNote")}</p>
      {canManage ? (
        <Button onClick={submit} disabled={save.isPending}>
          {t("saveAssignments")}
        </Button>
      ) : null}
    </section>
  );
}

export function EmployeeDetailPage({ employeeId }: { employeeId: string }) {
  const t = useTranslations("employees");
  const tc = useTranslations("common");
  const canManage = useHasPermission("users.manage");
  const employee = useEmployee(employeeId);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);
  const activity = useEmployeeActivity(employeeId, { page, pageSize });

  if (employee.isLoading) return <Skeleton className="h-64 w-full" />;
  if (employee.isError || !employee.data) {
    return (
      <ErrorState
        title={userFacingError(employee.error, tc("error"), tc("forbidden"))}
        onRetry={() => employee.refetch()}
      />
    );
  }
  const data = employee.data;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/employees" className="text-sm text-muted hover:text-ink">
          ← {t("title")}
        </Link>
        <h1 className="mt-1 font-display text-4xl">{data.fullName}</h1>
        <p className="mt-1 text-sm text-muted">
          {data.employeeCode} · {data.email} · {data.role.name}
        </p>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <ProfileForm key={`${data.id}-profile`} employee={data} canManage={canManage} />
        <div className="space-y-6">
          <StatusPanel employee={data} canManage={canManage} />
          <AssignmentsPanel
            key={`${data.id}-${data.branches.length}-${data.warehouses.length}`}
            employee={data}
            canManage={canManage}
          />
        </div>
      </div>
      <section>
        <h2 className="font-display text-2xl">{t("activity")}</h2>
        <div className="mt-4">
          <ActivityTable
            rows={activity.data?.data ?? []}
            total={activity.data?.meta.total ?? 0}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
            isLoading={activity.isLoading}
            error={activity.isError ? userFacingError(activity.error, tc("error"), tc("forbidden")) : undefined}
            onRetry={() => activity.refetch()}
            showUser={false}
          />
        </div>
      </section>
    </div>
  );
}
