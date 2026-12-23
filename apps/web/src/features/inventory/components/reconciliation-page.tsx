"use client";

import type { ReconciliationIssueSummary } from "@daljir/types";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Card } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useReconciliationRuns, useRunReconciliation } from "@/features/inventory/control-hooks";

export function ReconciliationPage() {
  const t = useTranslations("reconciliation");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canRun = useHasPermission("inventory.adjust");
  const runs = useReconciliationRuns();
  const run = useRunReconciliation();
  const latest = runs.data?.[0];

  async function runNow() {
    try {
      const result = await run.mutateAsync();
      toast({
        title: result.status === "OK" ? t("okToast") : t("mismatchToast", { count: result.issueCount }),
        variant: result.status === "OK" ? "success" : "error",
      });
    } catch (error) {
      toast({ title: userFacingError(error, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<ReconciliationIssueSummary>[] = [
    { id: "check", header: t("check"), accessor: (row) => t(`checkName.${row.check}`) },
    {
      id: "product",
      header: t("product"),
      accessor: (row) =>
        row.productName ? `${row.productName}${row.productSku ? ` (${row.productSku})` : ""}` : (row.productId ?? "—"),
    },
    {
      id: "where",
      header: t("where"),
      accessor: (row) =>
        [row.warehouseName, row.batchNumber ? `${t("batch")} ${row.batchNumber}` : null].filter(Boolean).join(" · ") ||
        "—",
    },
    { id: "expected", header: t("expected"), align: "end", accessor: (row) => row.expected },
    { id: "actual", header: t("actual"), align: "end", accessor: (row) => row.actual },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-4xl">{t("title")}</h1>
        {canRun ? (
          <Button onClick={runNow} disabled={run.isPending}>
            {run.isPending ? t("running") : t("runNow")}
          </Button>
        ) : null}
      </div>
      <p className="mt-2 max-w-3xl text-sm text-muted">{t("intro")}</p>

      <Card className="mt-6 max-w-xl p-5">
        {runs.isLoading ? (
          <p className="text-muted">…</p>
        ) : runs.isError ? (
          <p className="text-sm text-red-700">{userFacingError(runs.error, tc("error"), tc("forbidden"))}</p>
        ) : latest ? (
          <div className="flex items-center gap-3">
            <Badge variant={latest.status === "OK" ? "success" : "danger"}>
              {latest.status === "OK" ? t("statusOk") : t("statusMismatch", { count: latest.issueCount })}
            </Badge>
            <span className="text-sm text-muted">
              {t("lastRun")} {formatDateTime(latest.createdAt)}
            </span>
          </div>
        ) : (
          <p className="text-sm text-muted">{t("never")}</p>
        )}
      </Card>

      {latest && latest.status === "MISMATCH" ? (
        <div className="mt-6">
          <h2 className="text-lg font-semibold">{t("issues")}</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">{t("issuesBody")}</p>
          <div className="mt-3">
            <DataTable
              caption={t("issues")}
              columns={columns}
              data={latest.issues}
              getRowId={(row) => `${row.check}:${row.warehouseId}:${row.productId}:${row.variantId}:${row.batchId}`}
              emptyTitle={t("statusOk")}
            />
          </div>
        </div>
      ) : null}

      {runs.data && runs.data.length > 1 ? (
        <div className="mt-8">
          <h2 className="text-lg font-semibold">{t("history")}</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {runs.data.slice(1, 10).map((row) => (
              <li key={row.id} className="flex items-center gap-3">
                <span className="w-44 text-muted">{formatDateTime(row.createdAt)}</span>
                <Badge variant={row.status === "OK" ? "success" : "danger"}>
                  {row.status === "OK" ? t("statusOk") : t("statusMismatch", { count: row.issueCount })}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
