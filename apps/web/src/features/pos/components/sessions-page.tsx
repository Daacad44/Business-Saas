"use client";

import type { CashierSessionSummary } from "@daljir/types";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Pagination } from "@/components/ui/pagination";
import { formatDateTime, formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useSessions } from "../hooks";

/** Cash drawer history: who sold where, and whether the cash matched. */
export function SessionsPage() {
  const t = useTranslations("pos.sessions");
  const tc = useTranslations("common");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [status, setStatus] = React.useState("");
  const sessions = useSessions({ page, pageSize, status: status || undefined });

  const columns: DataTableColumn<CashierSessionSummary>[] = [
    { id: "till", header: t("till"), accessor: (row) => row.terminalName ?? "—" },
    { id: "cashier", header: t("cashier"), accessor: (row) => row.cashierName ?? "—" },
    { id: "opened", header: t("opened"), accessor: (row) => formatDateTime(row.openedAt) },
    { id: "closed", header: t("closed"), accessor: (row) => (row.closedAt ? formatDateTime(row.closedAt) : "—") },
    { id: "float", header: t("float"), align: "end", accessor: (row) => formatMoney(row.openingFloat) },
    {
      id: "expected",
      header: t("expected"),
      align: "end",
      accessor: (row) => (row.expectedCash ? formatMoney(row.expectedCash) : "—"),
    },
    {
      id: "counted",
      header: t("counted"),
      align: "end",
      accessor: (row) => (row.countedCash ? formatMoney(row.countedCash) : "—"),
    },
    {
      id: "variance",
      header: t("variance"),
      align: "end",
      accessor: (row) =>
        row.cashVariance === null ? (
          "—"
        ) : (
          <Badge
            variant={Number(row.cashVariance) === 0 ? "success" : Number(row.cashVariance) < 0 ? "danger" : "warning"}
          >
            {formatMoney(row.cashVariance)}
          </Badge>
        ),
    },
    {
      id: "status",
      header: t("status"),
      accessor: (row) => (
        <Badge variant={row.status === "OPEN" ? "info" : "neutral"}>
          {row.status === "OPEN" ? t("open") : t("closedStatus")}
        </Badge>
      ),
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-display text-4xl">{t("title")}</h1>
        <select
          aria-label={t("status")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          className="h-10 rounded-xl border border-line bg-paper px-3 text-sm"
        >
          <option value="">{t("all")}</option>
          <option value="OPEN">{t("open")}</option>
          <option value="CLOSED">{t("closedStatus")}</option>
        </select>
      </div>
      <div className="mt-6 space-y-4">
        <DataTable
          caption={t("title")}
          columns={columns}
          data={sessions.data?.data ?? []}
          getRowId={(row) => row.id}
          isLoading={sessions.isLoading}
          error={sessions.isError ? userFacingError(sessions.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => sessions.refetch()}
          emptyTitle={t("empty")}
          emptyDescription={t("emptyDescription")}
        />
        <Pagination
          page={page}
          pageSize={pageSize}
          totalItems={sessions.data?.meta.total ?? 0}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      </div>
    </div>
  );
}
