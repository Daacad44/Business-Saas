"use client";

import type { PurchaseRequestDetail } from "@daljir/types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Pagination } from "@/components/ui/pagination";
import { formatDate, formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { usePurchaseRequests } from "../hooks";
import { RequestStatusBadge } from "./request-status";

const STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "CONVERTED", "CANCELLED"] as const;

export function PurchaseRequestsPage() {
  const t = useTranslations("purchaseRequests");
  const tc = useTranslations("common");
  const router = useRouter();
  const canCreate = useHasPermission("purchases.create");
  const canApprove = useHasPermission("purchases.approve");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [status, setStatus] = React.useState(canApprove ? "SUBMITTED" : "");
  const [mine, setMine] = React.useState(false);
  const requests = usePurchaseRequests({ page, pageSize, status: status || undefined, mine: mine || undefined });

  const columns: DataTableColumn<PurchaseRequestDetail>[] = [
    { id: "number", header: t("number"), accessor: (row) => row.requestNumber },
    { id: "date", header: t("date"), accessor: (row) => formatDate(row.createdAt) },
    { id: "by", header: t("requestedBy"), accessor: (row) => row.requestedByName ?? "—" },
    { id: "warehouse", header: t("warehouse"), accessor: (row) => row.warehouseName ?? "—" },
    { id: "needed", header: t("neededBy"), accessor: (row) => (row.neededBy ? formatDate(row.neededBy) : "—") },
    { id: "lines", header: t("lines"), align: "end", accessor: (row) => row.items.length },
    {
      id: "estimate",
      header: t("estimate"),
      align: "end",
      accessor: (row) => (row.estimatedTotal ? formatMoney(row.estimatedTotal) : "—"),
    },
    { id: "status", header: t("statusLabel"), accessor: (row) => <RequestStatusBadge status={row.status} /> },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted">{t("description")}</p>
        </div>
        {canCreate ? (
          <Link href="/purchase-requests/new">
            <Button>{t("new")}</Button>
          </Link>
        ) : null}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <select
          aria-label={t("statusLabel")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          className="h-10 rounded-xl border border-line bg-paper px-3 text-sm"
        >
          <option value="">{t("allStatuses")}</option>
          {STATUSES.map((value) => (
            <option key={value} value={value}>
              {t(`status.${value}`)}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={mine} onChange={(event) => setMine(event.target.checked)} /> {t("mine")}
        </label>
      </div>
      <div className="mt-4 space-y-4">
        <DataTable
          caption={t("title")}
          columns={columns}
          data={requests.data?.data ?? []}
          getRowId={(row) => row.id}
          isLoading={requests.isLoading}
          error={requests.isError ? userFacingError(requests.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => requests.refetch()}
          emptyTitle={t("empty")}
          emptyDescription={t("emptyDescription")}
          onRowClick={(row) => router.push(`/purchase-requests/${row.id}`)}
        />
        <Pagination
          page={page}
          pageSize={pageSize}
          totalItems={requests.data?.meta.total ?? 0}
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
