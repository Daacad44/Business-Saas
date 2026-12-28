"use client";

import type { PaymentRequestSummary } from "@daljir/types";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { formatDateTime, formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useCancelPaymentRequest } from "../hooks";
import { PaymentRequestBadge } from "./payment-request-status";
import { ResolveModal } from "./resolve-modal";

export function PaymentRequestsTable({
  rows,
  isLoading,
  error,
  onRetry,
  showDebt = true,
}: {
  rows: PaymentRequestSummary[];
  isLoading: boolean;
  error?: string;
  onRetry: () => void;
  showDebt?: boolean;
}) {
  const t = useTranslations("paymentRequests");
  const tm = useTranslations("debts.method");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canCollect = useHasPermission("debts.collect");
  const cancel = useCancelPaymentRequest();
  const [resolving, setResolving] = React.useState<PaymentRequestSummary | null>(null);

  async function cancelRow(row: PaymentRequestSummary) {
    try {
      await cancel.mutateAsync(row.id);
      toast({ title: t("cancelled"), variant: "success" });
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<PaymentRequestSummary>[] = [
    {
      id: "reference",
      header: t("reference"),
      accessor: (row) => <span className="tabular-nums">{row.reference}</span>,
    },
    ...(showDebt
      ? [
          {
            id: "customer",
            header: t("customer"),
            accessor: (row: PaymentRequestSummary) =>
              row.purpose === "POS_SALE" ? (
                <div>
                  <span className="text-ink">{row.customerName ?? t("walkIn")}</span>
                  {row.saleId ? (
                    <Link className="ml-1 text-brand underline" href={`/sales/${row.saleId}`}>
                      · {row.saleNumber}
                    </Link>
                  ) : row.status === "SUCCEEDED" ? (
                    <p className="mt-0.5 text-xs font-semibold text-amber-700">{t("notInSale")}</p>
                  ) : (
                    <p className="mt-0.5 text-xs text-muted">{t("atTill")}</p>
                  )}
                </div>
              ) : (
                <Link className="text-brand underline" href={`/debts/${row.debtId}`}>
                  {row.customerName ?? "—"} · {row.invoiceNumber}
                </Link>
              ),
          },
        ]
      : []),
    { id: "amount", header: t("amount"), align: "end", accessor: (row) => formatMoney(row.amount) },
    { id: "method", header: t("method"), accessor: (row) => tm(row.method) },
    { id: "phone", header: t("phone"), accessor: (row) => <span className="tabular-nums">{row.payerPhone}</span> },
    {
      id: "status",
      header: t("statusLabel"),
      accessor: (row) => (
        <div>
          <PaymentRequestBadge status={row.status} />
          {row.lastError ? <p className="mt-1 max-w-56 text-xs text-muted">{row.lastError}</p> : null}
        </div>
      ),
    },
    { id: "created", header: t("created"), accessor: (row) => formatDateTime(row.createdAt) },
  ];

  return (
    <>
      <DataTable
        caption={t("title")}
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        isLoading={isLoading}
        error={error}
        onRetry={onRetry}
        emptyTitle={t("empty")}
        rowActions={
          canCollect
            ? (row) =>
                row.status === "UNKNOWN" ? (
                  <Button size="sm" variant="secondary" onClick={() => setResolving(row)}>
                    {t("resolve")}
                  </Button>
                ) : row.status === "PENDING" ? (
                  <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => cancelRow(row)}>
                    {tc("cancel")}
                  </Button>
                ) : null
            : undefined
        }
      />
      {resolving ? <ResolveModal request={resolving} onClose={() => setResolving(null)} /> : null}
    </>
  );
}
