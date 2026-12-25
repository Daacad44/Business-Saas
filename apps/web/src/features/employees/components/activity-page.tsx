"use client";

import { useTranslations } from "next-intl";
import * as React from "react";
import { SelectField, TextField } from "@/components/ui/form-field";
import { userFacingError } from "@/lib/form-resolver";
import { useActivity, useActivityFilters, useEmployees } from "../hooks";
import { ActivityTable, useActionLabel } from "./activity-table";
import { useHasPermission } from "@/lib/permissions";

export function ActivityPage() {
  const t = useTranslations("activity");
  const tc = useTranslations("common");
  const label = useActionLabel();
  const canSeeEmployees = useHasPermission("employees.read");
  const filters = useActivityFilters();
  const employees = useEmployees(canSeeEmployees);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [userId, setUserId] = React.useState("");
  const [action, setAction] = React.useState("");
  const [entityType, setEntityType] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const log = useActivity({
    page,
    pageSize,
    userId: userId || undefined,
    action: action || undefined,
    entityType: entityType || undefined,
    from: from || undefined,
    to: to || undefined,
  });

  const set = (setter: (value: string) => void) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setter(event.target.value);
    setPage(1);
  };

  return (
    <div>
      <h1 className="font-display text-4xl">{t("title")}</h1>
      <p className="mt-1 max-w-2xl text-sm text-muted">{t("description")}</p>
      <div className="mt-6 flex flex-wrap items-end gap-3">
        {canSeeEmployees ? (
          <SelectField label={t("who")} value={userId} onChange={set(setUserId)}>
            <option value="">{t("everyone")}</option>
            {(employees.data ?? []).map((employee) => (
              <option key={employee.userId} value={employee.userId}>
                {employee.fullName}
              </option>
            ))}
          </SelectField>
        ) : null}
        <SelectField label={t("action")} value={action} onChange={set(setAction)}>
          <option value="">{t("allActions")}</option>
          {(filters.data?.actions ?? []).map((value) => (
            <option key={value} value={value}>
              {label(value)}
            </option>
          ))}
        </SelectField>
        <SelectField label={t("record")} value={entityType} onChange={set(setEntityType)}>
          <option value="">{t("allRecords")}</option>
          {(filters.data?.entityTypes ?? []).map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </SelectField>
        <TextField label={t("from")} type="date" value={from} max={to || undefined} onChange={set(setFrom)} />
        <TextField label={t("to")} type="date" value={to} min={from || undefined} onChange={set(setTo)} />
      </div>
      <div className="mt-4">
        <ActivityTable
          rows={log.data?.data ?? []}
          total={log.data?.meta.total ?? 0}
          page={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          isLoading={log.isLoading}
          error={log.isError ? userFacingError(log.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => log.refetch()}
        />
      </div>
    </div>
  );
}
