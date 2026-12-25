"use client";

import type { ActivityEntry } from "@daljir/types";
import { useTranslations } from "next-intl";
import * as React from "react";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Pagination } from "@/components/ui/pagination";
import { formatDateTime } from "@/lib/format";

/** "employee.suspended" → "Employee suspended"; known actions get a translated label. */
export function useActionLabel() {
  const t = useTranslations("activity");
  return (action: string) => {
    const key = `actions.${action.replaceAll(".", "_")}`;
    return t.has(key) ? t(key) : action.replaceAll(/[._]/g, " ").replace(/^./, (c) => c.toUpperCase());
  };
}

function Details({ entry }: { entry: ActivityEntry }) {
  const t = useTranslations("activity");
  const [open, setOpen] = React.useState(false);
  const metadata = Object.entries(entry.metadata ?? {}).filter(([, value]) => value !== null && value !== "");
  if (!entry.hasChanges && metadata.length === 0) return <span className="text-muted">—</span>;
  return (
    <div className="text-xs">
      <button type="button" className="text-brand underline" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t("hideDetails") : t("showDetails")}
      </button>
      {open ? (
        <div className="mt-2 space-y-2">
          {metadata.length ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              {metadata.map(([key, value]) => (
                <React.Fragment key={key}>
                  <dt className="text-muted">{key}</dt>
                  <dd className="break-all">{typeof value === "object" ? JSON.stringify(value) : String(value)}</dd>
                </React.Fragment>
              ))}
            </dl>
          ) : null}
          {entry.hasChanges ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <p className="font-medium">{t("before")}</p>
                <pre className="mt-1 max-h-48 overflow-auto rounded-xl bg-canvas p-2">
                  {JSON.stringify(entry.beforeState, null, 2)}
                </pre>
              </div>
              <div>
                <p className="font-medium">{t("after")}</p>
                <pre className="mt-1 max-h-48 overflow-auto rounded-xl bg-canvas p-2">
                  {JSON.stringify(entry.afterState, null, 2)}
                </pre>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function ActivityTable({
  rows,
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  isLoading,
  error,
  onRetry,
  showUser = true,
}: {
  rows: ActivityEntry[];
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  isLoading: boolean;
  error?: string;
  onRetry: () => void;
  showUser?: boolean;
}) {
  const t = useTranslations("activity");
  const label = useActionLabel();
  const columns: DataTableColumn<ActivityEntry>[] = [
    { id: "when", header: t("when"), accessor: (row) => formatDateTime(row.createdAt) },
    ...(showUser
      ? [{ id: "who", header: t("who"), accessor: (row: ActivityEntry) => row.userName ?? t("system") }]
      : []),
    { id: "action", header: t("action"), accessor: (row) => label(row.action) },
    { id: "entity", header: t("record"), accessor: (row) => row.entityType },
    { id: "details", header: t("details"), accessor: (row) => <Details entry={row} /> },
  ];
  return (
    <div className="space-y-4">
      <DataTable
        caption={t("title")}
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        isLoading={isLoading}
        error={error}
        onRetry={onRetry}
        emptyTitle={t("empty")}
        emptyDescription={t("emptyDescription")}
      />
      <Pagination
        page={page}
        pageSize={pageSize}
        totalItems={total}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />
    </div>
  );
}
