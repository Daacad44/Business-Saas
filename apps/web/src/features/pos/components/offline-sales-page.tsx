"use client";

import type { PosConflictType, PosTransactionSummary } from "@daljir/types";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { TextareaField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { useToast } from "@/components/ui/toast";
import { formatDateTime, formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useResolveTransaction, useTransactions } from "../hooks";

type Action = "ACCEPT" | "RETRY" | "REJECT";

/** Mirrors `allowedResolutions` in the API. */
const ACTIONS: Record<PosConflictType, Action[]> = {
  PRICE_CHANGED: ["ACCEPT", "REJECT"],
  SESSION_CLOSED: ["ACCEPT", "REJECT"],
  CASHIER_SUSPENDED: ["ACCEPT", "REJECT"],
  INSUFFICIENT_STOCK: ["RETRY", "REJECT"],
  INVALID_CONFIGURATION: ["RETRY", "REJECT"],
};

/** Offline sales the server held back, for a manager to decide (blueprint 18.3). */
export function OfflineSalesPage() {
  const t = useTranslations("pos.offlineSales");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canManage = useHasPermission("pos.manage");
  const [status, setStatus] = React.useState("CONFLICT");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const rows = useTransactions({ page, pageSize, status: status || undefined });
  const resolve = useResolveTransaction();
  const [deciding, setDeciding] = React.useState<{ row: PosTransactionSummary; action: Action } | null>(null);
  const [note, setNote] = React.useState("");

  async function confirm() {
    if (!deciding) return;
    try {
      await resolve.mutateAsync({ id: deciding.row.id, action: deciding.action, note: note.trim() || undefined });
      toast({ title: t(`done.${deciding.action}`), variant: "success" });
      setDeciding(null);
      setNote("");
    } catch (error) {
      toast({ title: userFacingError(error, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<PosTransactionSummary>[] = [
    { id: "when", header: t("when"), accessor: (row) => formatDateTime(row.clientCreatedAt) },
    { id: "cashier", header: t("cashier"), accessor: (row) => row.cashierName ?? "—" },
    {
      id: "status",
      header: t("status"),
      accessor: (row) => (
        <Badge variant={row.status === "SYNCED" ? "success" : row.status === "CONFLICT" ? "warning" : "neutral"}>
          {t(`statuses.${row.status}`)}
        </Badge>
      ),
    },
    {
      id: "problem",
      header: t("problem"),
      accessor: (row) =>
        row.conflictType ? (
          <div>
            <p className="font-semibold">{t(`conflicts.${row.conflictType}`)}</p>
            <p className="text-xs text-muted">{row.conflictDetail}</p>
          </div>
        ) : (
          (row.resolution ?? "—")
        ),
    },
    {
      id: "sale",
      header: t("sale"),
      accessor: (row) =>
        row.saleId ? (
          <Link className="text-brand underline" href={`/sales/${row.saleId}`}>
            {row.totalAmount ? formatMoney(row.totalAmount) : t("open")}
          </Link>
        ) : (
          "—"
        ),
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted">{t("description")}</p>
        </div>
        <select
          aria-label={t("status")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          className="h-10 rounded-xl border border-line bg-paper px-3 text-sm"
        >
          <option value="CONFLICT">{t("statuses.CONFLICT")}</option>
          <option value="SYNCED">{t("statuses.SYNCED")}</option>
          <option value="REJECTED">{t("statuses.REJECTED")}</option>
          <option value="">{t("all")}</option>
        </select>
      </div>
      <div className="mt-6 space-y-4">
        <DataTable
          caption={t("title")}
          columns={columns}
          data={rows.data?.data ?? []}
          getRowId={(row) => row.id}
          isLoading={rows.isLoading}
          error={rows.isError ? userFacingError(rows.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => rows.refetch()}
          emptyTitle={t("empty")}
          emptyDescription={t("emptyDescription")}
          rowActions={
            canManage
              ? (row) =>
                  row.status === "CONFLICT" && row.conflictType ? (
                    <div className="flex justify-end gap-2">
                      {ACTIONS[row.conflictType].map((action) => (
                        <Button
                          key={action}
                          size="sm"
                          variant={action === "REJECT" ? "ghost" : "secondary"}
                          onClick={() => setDeciding({ row, action })}
                        >
                          {t(`actions.${action}`)}
                        </Button>
                      ))}
                    </div>
                  ) : null
              : undefined
          }
        />
        <Pagination
          page={page}
          pageSize={pageSize}
          totalItems={rows.data?.meta.total ?? 0}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      </div>
      <Modal
        open={Boolean(deciding)}
        onClose={() => setDeciding(null)}
        title={deciding ? t(`actions.${deciding.action}`) : ""}
        description={deciding ? t(`explain.${deciding.action}`) : undefined}
        preventClose={resolve.isPending}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeciding(null)} disabled={resolve.isPending}>
              {tc("cancel")}
            </Button>
            <Button onClick={confirm} disabled={resolve.isPending}>
              {deciding ? t(`actions.${deciding.action}`) : ""}
            </Button>
          </>
        }
      >
        <TextareaField label={t("note")} value={note} onChange={(event) => setNote(event.target.value)} />
      </Modal>
    </div>
  );
}
