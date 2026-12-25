"use client";

import type { AccountingPeriodSummary } from "@daljir/types";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { formatDate, formatDateTime } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useClosePeriod, usePeriods, useReopenPeriod } from "../hooks";
import { PageHeader } from "./shared";

export function PeriodsPage() {
  const t = useTranslations("accounting");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canManage = useHasPermission("accounting.manage");
  const canReopen = useHasPermission("settings.manage");
  const periods = usePeriods();
  const close = useClosePeriod();
  const reopen = useReopenPeriod();
  const [target, setTarget] = React.useState<{ period: AccountingPeriodSummary; action: "close" | "reopen" } | null>(
    null,
  );

  const rows = periods.data ?? [];
  // Only the latest closed month can be reopened, and only the earliest open one closed.
  const latestClosed = rows.find((row) => row.status === "CLOSED")?.id;
  const earliestOpen = [...rows].reverse().find((row) => row.status === "OPEN")?.id;

  async function confirm() {
    if (!target) return;
    try {
      if (target.action === "close") await close.mutateAsync(target.period.id);
      else await reopen.mutateAsync(target.period.id);
      toast({ title: target.action === "close" ? t("periodClosed") : t("periodReopened"), variant: "success" });
      setTarget(null);
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<AccountingPeriodSummary>[] = [
    { id: "name", header: t("period"), accessor: (row) => row.name },
    { id: "starts", header: t("from"), accessor: (row) => formatDate(row.startsAt) },
    // endsAt is exclusive: show the last day of the month.
    { id: "ends", header: t("to"), accessor: (row) => formatDate(new Date(new Date(row.endsAt).getTime() - 1)) },
    { id: "entries", header: t("entries"), align: "end", accessor: (row) => row.entryCount },
    {
      id: "status",
      header: t("statusLabel"),
      accessor: (row) => (
        <Badge variant={row.status === "OPEN" ? "success" : "neutral"}>{t(`periodStatus.${row.status}`)}</Badge>
      ),
    },
    { id: "closedAt", header: t("closedAt"), accessor: (row) => (row.closedAt ? formatDateTime(row.closedAt) : "—") },
  ];

  return (
    <div>
      <PageHeader title={t("periodsTitle")} description={t("periodsDescription")} />
      <div className="mt-6">
        <DataTable
          caption={t("periodsTitle")}
          columns={columns}
          data={rows}
          getRowId={(row) => row.id}
          isLoading={periods.isLoading}
          error={periods.isError ? userFacingError(periods.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => periods.refetch()}
          emptyTitle={t("noPeriods")}
          emptyDescription={t("noPeriodsDescription")}
          rowActions={(row) =>
            canManage && row.id === earliestOpen ? (
              <Button size="sm" variant="secondary" onClick={() => setTarget({ period: row, action: "close" })}>
                {t("closePeriod")}
              </Button>
            ) : canReopen && row.id === latestClosed ? (
              <Button size="sm" variant="ghost" onClick={() => setTarget({ period: row, action: "reopen" })}>
                {t("reopenPeriod")}
              </Button>
            ) : null
          }
        />
      </div>
      <ConfirmDialog
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        onConfirm={confirm}
        pending={close.isPending || reopen.isPending}
        destructive={target?.action === "reopen"}
        title={target ? t(`confirm.${target.action}Period.title`, { name: target.period.name }) : ""}
        description={target ? t(`confirm.${target.action}Period.description`) : ""}
        confirmLabel={target ? t(`confirm.${target.action}Period.label`) : undefined}
      />
    </div>
  );
}
