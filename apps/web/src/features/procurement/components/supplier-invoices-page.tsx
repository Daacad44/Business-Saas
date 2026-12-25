"use client";

import type { SupplierInvoiceSummary } from "@daljir/types";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Pagination } from "@/components/ui/pagination";
import { useToast } from "@/components/ui/toast";
import { formatDate, formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useApproveSupplierInvoice, useSupplierInvoices } from "../hooks";
import { InvoiceStatusBadge } from "./request-status";

export function SupplierInvoicesPage() {
  const t = useTranslations("supplierInvoices");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canApprove = useHasPermission("purchases.approve");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [status, setStatus] = React.useState("");
  const invoices = useSupplierInvoices({ page, pageSize, status: status || undefined });
  const approve = useApproveSupplierInvoice();
  const [approving, setApproving] = React.useState<SupplierInvoiceSummary | null>(null);

  async function confirm() {
    if (!approving) return;
    try {
      await approve.mutateAsync({ id: approving.id });
      toast({ title: t("approved"), variant: "success" });
      setApproving(null);
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<SupplierInvoiceSummary>[] = [
    { id: "number", header: t("number"), accessor: (row) => row.invoiceNumber },
    { id: "supplier", header: t("supplier"), accessor: (row) => row.supplierName ?? "—" },
    {
      id: "receipt",
      header: t("receipt"),
      accessor: (row) => (
        <Link className="text-brand underline" href={`/purchases/${row.purchaseId}`}>
          {row.purchaseNumber}
        </Link>
      ),
    },
    { id: "date", header: t("invoiceDate"), accessor: (row) => formatDate(row.invoiceDate) },
    { id: "due", header: t("dueDate"), accessor: (row) => (row.dueDate ? formatDate(row.dueDate) : "—") },
    { id: "billed", header: t("billed"), align: "end", accessor: (row) => formatMoney(row.billedAmount) },
    { id: "received", header: t("received"), align: "end", accessor: (row) => formatMoney(row.receivedAmount) },
    {
      id: "variance",
      header: t("variance"),
      align: "end",
      accessor: (row) => (Number(row.variance) === 0 ? "—" : formatMoney(row.variance)),
    },
    { id: "status", header: t("statusLabel"), accessor: (row) => <InvoiceStatusBadge status={row.status} /> },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted">{t("description")}</p>
        </div>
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
          <option value="VARIANCE">{t("status.VARIANCE")}</option>
          <option value="MATCHED">{t("status.MATCHED")}</option>
          <option value="APPROVED">{t("status.APPROVED")}</option>
        </select>
      </div>
      <div className="mt-6 space-y-4">
        <DataTable
          caption={t("title")}
          columns={columns}
          data={invoices.data?.data ?? []}
          getRowId={(row) => row.id}
          isLoading={invoices.isLoading}
          error={invoices.isError ? userFacingError(invoices.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => invoices.refetch()}
          emptyTitle={t("empty")}
          emptyDescription={t("emptyDescription")}
          rowActions={
            canApprove
              ? (row) =>
                  row.status === "VARIANCE" ? (
                    <Button size="sm" variant="secondary" onClick={() => setApproving(row)}>
                      {t("approve")}
                    </Button>
                  ) : null
              : undefined
          }
        />
        <Pagination
          page={page}
          pageSize={pageSize}
          totalItems={invoices.data?.meta.total ?? 0}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      </div>
      <ConfirmDialog
        open={Boolean(approving)}
        onClose={() => setApproving(null)}
        onConfirm={confirm}
        pending={approve.isPending}
        title={t("approveTitle")}
        description={approving ? t("approveDescription", { variance: formatMoney(approving.variance) }) : ""}
        confirmLabel={t("approve")}
      />
    </div>
  );
}
