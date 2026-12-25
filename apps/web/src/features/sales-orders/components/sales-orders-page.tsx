"use client";

import type { SalesOrderDetail } from "@daljir/types";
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
import { useSalesOrders } from "../hooks";
import { isQuoteExpired, OrderStatusBadge } from "./status-badge";

const STATUSES = ["QUOTATION", "CONFIRMED", "FULFILLED", "CANCELLED"] as const;

export function SalesOrdersPage() {
  const t = useTranslations("salesOrders");
  const tc = useTranslations("common");
  const router = useRouter();
  const canCreate = useHasPermission("sales.create");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [status, setStatus] = React.useState("");
  const [search, setSearch] = React.useState("");
  const orders = useSalesOrders({ page, pageSize, status: status || undefined, search: search.trim() || undefined });

  const columns: DataTableColumn<SalesOrderDetail>[] = [
    { id: "number", header: t("number"), accessor: (row) => row.orderNumber },
    { id: "date", header: t("date"), accessor: (row) => formatDate(row.createdAt) },
    { id: "customer", header: t("customer"), accessor: (row) => row.customerName ?? t("walkIn") },
    {
      id: "validUntil",
      header: t("validUntil"),
      accessor: (row) => (row.validUntil ? formatDate(row.validUntil) : "—"),
    },
    { id: "total", header: t("total"), align: "end", accessor: (row) => formatMoney(row.totalAmount) },
    {
      id: "status",
      header: t("statusLabel"),
      accessor: (row) => <OrderStatusBadge status={row.status} expired={isQuoteExpired(row)} />,
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-display text-4xl">{t("title")}</h1>
        {canCreate ? (
          <Link href="/sales-orders/new">
            <Button>{t("new")}</Button>
          </Link>
        ) : null}
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        <input
          aria-label={t("search")}
          placeholder={t("search")}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          className="h-10 w-64 rounded-xl border border-line bg-paper px-3 text-sm"
        />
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
      </div>
      <div className="mt-4 space-y-4">
        <DataTable
          caption={t("title")}
          columns={columns}
          data={orders.data?.data ?? []}
          getRowId={(row) => row.id}
          isLoading={orders.isLoading}
          error={orders.isError ? userFacingError(orders.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => orders.refetch()}
          emptyTitle={t("empty")}
          emptyDescription={t("emptyDescription")}
          onRowClick={(row) => router.push(`/sales-orders/${row.id}`)}
        />
        <Pagination
          page={page}
          pageSize={pageSize}
          totalItems={orders.data?.meta.total ?? 0}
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
