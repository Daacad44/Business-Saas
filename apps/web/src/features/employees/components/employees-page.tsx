"use client";

import type { EmployeeSummary, EmploymentStatus } from "@daljir/types";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { SelectField } from "@/components/ui/form-field";
import { SearchInput } from "@/components/ui/search-input";
import { formatDateTime } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useEmployees } from "../hooks";
import { ModuleKpis } from "@/features/overview/components/kpi-cards";

export const STATUSES: readonly EmploymentStatus[] = ["ACTIVE", "ON_LEAVE", "SUSPENDED", "TERMINATED"];

export function StatusBadge({ status }: { status: EmploymentStatus }) {
  const t = useTranslations("employees");
  const variant =
    status === "ACTIVE" ? "success" : status === "ON_LEAVE" ? "info" : status === "SUSPENDED" ? "warning" : "neutral";
  return <Badge variant={variant}>{t(`status.${status}`)}</Badge>;
}

export function WorkplaceSummary({ employee }: { employee: EmployeeSummary }) {
  const t = useTranslations("employees");
  const places = [...employee.branches, ...employee.warehouses].map((place) => place.name);
  if (employee.unrestricted || places.length === 0) return <span className="text-muted">{t("everywhere")}</span>;
  return <span>{places.join(", ")}</span>;
}

export function EmployeesPage() {
  const t = useTranslations("employees");
  const tc = useTranslations("common");
  const employees = useEmployees();
  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState("");

  const needle = search.trim().toLowerCase();
  const rows = (employees.data ?? []).filter(
    (row) =>
      (!status || row.employmentStatus === status) &&
      (!needle ||
        [row.fullName, row.email, row.employeeCode, row.jobTitle ?? "", row.department ?? ""].some((value) =>
          value.toLowerCase().includes(needle),
        )),
  );

  const columns: DataTableColumn<EmployeeSummary>[] = [
    { id: "code", header: t("code"), accessor: (row) => <span className="tabular-nums">{row.employeeCode}</span> },
    {
      id: "name",
      header: t("name"),
      accessor: (row) => (
        <div>
          <Link className="font-medium text-brand underline" href={`/employees/${row.id}`}>
            {row.fullName}
          </Link>
          <p className="text-xs text-muted">{row.email}</p>
        </div>
      ),
    },
    { id: "title", header: t("jobTitle"), accessor: (row) => row.jobTitle ?? "—" },
    { id: "role", header: t("role"), accessor: (row) => row.role.name },
    { id: "where", header: t("worksAt"), accessor: (row) => <WorkplaceSummary employee={row} /> },
    { id: "status", header: t("statusLabel"), accessor: (row) => <StatusBadge status={row.employmentStatus} /> },
    {
      id: "login",
      header: t("lastLogin"),
      accessor: (row) => (row.lastLoginAt ? formatDateTime(row.lastLoginAt) : t("never")),
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">{t("title")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">{t("description")}</p>
        </div>
        <Link href="/settings/team" className="text-sm text-brand underline">
          {t("inviteLink")}
        </Link>
      </div>
      <ModuleKpis module="employees" className="mt-6" />
      <div className="mt-6 flex flex-wrap items-end gap-3">
        <SearchInput
          value={search}
          onValueChange={setSearch}
          label={t("search")}
          placeholder={t("search")}
          className="w-full max-w-xs"
        />
        <SelectField label={t("statusLabel")} value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">{t("allStatuses")}</option>
          {STATUSES.map((value) => (
            <option key={value} value={value}>
              {t(`status.${value}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="mt-4">
        <DataTable
          caption={t("title")}
          columns={columns}
          data={rows}
          getRowId={(row) => row.id}
          isLoading={employees.isLoading}
          error={employees.isError ? userFacingError(employees.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => employees.refetch()}
          emptyTitle={t("empty")}
        />
      </div>
    </div>
  );
}
