"use client";

import type { LedgerCheck } from "@daljir/types";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { formatDateTime, formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useLedgerHealth, useSyncLedger } from "../hooks";
import { PageHeader } from "./shared";

export function LedgerHealthPage() {
  const t = useTranslations("accounting");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const health = useLedgerHealth();
  const sync = useSyncLedger();

  async function runSync() {
    try {
      const result = await sync.mutateAsync();
      toast({ title: t("synced", { posted: result.posted, reversed: result.reversed }), variant: "success" });
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const count = (row: LedgerCheck) => row.key === "PENDING_DOCUMENTS";
  const columns: DataTableColumn<LedgerCheck>[] = [
    {
      id: "check",
      header: t("check"),
      accessor: (row) => (
        <div>
          <p className="font-medium">{t(`checks.${row.key}.title`)}</p>
          <p className="text-xs text-muted">{t(`checks.${row.key}.description`)}</p>
        </div>
      ),
    },
    {
      id: "ledger",
      header: t("ledgerSide"),
      align: "end",
      accessor: (row) => (count(row) ? String(Number(row.ledger)) : formatMoney(row.ledger)),
    },
    {
      id: "subledger",
      header: t("subledgerSide"),
      align: "end",
      accessor: (row) => (count(row) ? String(Number(row.subledger)) : formatMoney(row.subledger)),
    },
    {
      id: "difference",
      header: t("differenceLabel"),
      align: "end",
      accessor: (row) => (count(row) ? String(Number(row.difference)) : formatMoney(row.difference)),
    },
    {
      id: "ok",
      header: t("statusLabel"),
      accessor: (row) => <Badge variant={row.ok ? "success" : "danger"}>{row.ok ? t("ok") : t("attention")}</Badge>,
    },
  ];

  return (
    <div>
      <PageHeader
        title={t("healthTitle")}
        description={
          health.data ? t("healthCheckedAt", { at: formatDateTime(health.data.checkedAt) }) : t("healthDescription")
        }
      >
        <Button variant="secondary" onClick={runSync} disabled={sync.isPending}>
          {t("syncNow")}
        </Button>
      </PageHeader>
      <div className="mt-6">
        <DataTable
          caption={t("healthTitle")}
          columns={columns}
          data={health.data?.checks ?? []}
          getRowId={(row) => row.key}
          isLoading={health.isLoading}
          error={health.isError ? userFacingError(health.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => health.refetch()}
        />
      </div>
    </div>
  );
}
