"use client";

import Link from "next/link";
import * as React from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard } from "@/components/ui/stat-card";
import { useToast } from "@/components/ui/toast";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { isPositiveDecimal, userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { DebtStatusBadges } from "@/features/debts/components/debt-status-badges";
import { useBusinessTimezone, useDebt, useRemindDebt } from "@/features/debts/hooks";
import { RequestPaymentPanel } from "@/features/integrations/components/request-payment-panel";
import { RecordPaymentModal } from "./record-payment-modal";
import type { DebtPaymentSummary } from "@daljir/types";

export function DebtDetailPage({ debtId }: { debtId: string }) {
  const t = useTranslations("debts");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canCollect = useHasPermission("debts.collect");
  const canRemind = useHasPermission("debts.remind");

  const debt = useDebt(debtId);
  const { timeZone } = useBusinessTimezone();
  const remindDebt = useRemindDebt();
  const [paymentModalOpen, setPaymentModalOpen] = React.useState(false);

  async function onRemind() {
    try {
      const result = await remindDebt.mutateAsync({ id: debtId, input: {} });
      toast({
        title: result.duplicated
          ? t("reminderAlreadySent")
          : result.delivered
            ? t("reminderSent")
            : t("reminderRecordedOnly"),
        variant: result.duplicated || !result.delivered ? "info" : "success",
      });
    } catch (error) {
      toast({ title: userFacingError(error, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  if (debt.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (debt.isError || !debt.data) {
    return (
      <ErrorState
        description={userFacingError(debt.error, tc("error"), tc("forbidden"))}
        onRetry={() => debt.refetch()}
      />
    );
  }

  const data = debt.data;
  const canPay = canCollect && data.status !== "PAID" && data.status !== "CANCELLED";
  const canSendReminder = canRemind && isPositiveDecimal(data.outstandingAmount);

  const paymentColumns: DataTableColumn<DebtPaymentSummary>[] = [
    { id: "paidAt", header: t("date"), accessor: (row) => formatDateTime(row.paidAt) },
    { id: "amount", header: t("amount"), align: "end", accessor: (row) => formatMoney(row.amount) },
    { id: "method", header: t("methodLabel"), accessor: (row) => t(`method.${row.method}`) },
    { id: "reference", header: t("reference"), accessor: (row) => row.reference ?? "—" },
  ];

  return (
    <div>
      <Link href="/debts" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        {t("backToDebts")}
      </Link>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">{data.customer.fullName}</h1>
          <p className="mt-1 text-sm text-muted">
            {t("dueDate")}: {formatDate(data.dueDate)}
          </p>
        </div>
        <DebtStatusBadges
          status={data.status}
          dueDate={data.dueDate}
          outstandingAmount={data.outstandingAmount}
          timeZone={timeZone}
        />
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3">
        <StatCard label={t("principalAmount")} value={formatMoney(data.principalAmount)} />
        <StatCard label={t("amountPaid")} value={formatMoney(data.amountPaid)} />
        <StatCard label={t("outstandingAmount")} value={formatMoney(data.outstandingAmount)} />
      </div>

      <div className="mt-6 flex flex-wrap gap-3">
        {canPay ? <Button onClick={() => setPaymentModalOpen(true)}>{t("recordPayment")}</Button> : null}
        {canSendReminder ? (
          <Button variant="secondary" onClick={onRemind} disabled={remindDebt.isPending}>
            <Send className="h-4 w-4" aria-hidden="true" />
            {t("sendReminder")}
          </Button>
        ) : null}
      </div>

      <div className="mt-8">
        <h2 className="font-display text-2xl">{t("paymentHistory")}</h2>
        <div className="mt-3">
          <DataTable
            caption={t("paymentHistory")}
            columns={paymentColumns}
            data={data.payments}
            getRowId={(row) => row.id}
            emptyTitle={t("noPayments")}
          />
        </div>
      </div>

      <RequestPaymentPanel
        debtId={debtId}
        outstandingAmount={data.outstandingAmount}
        customerPhone={data.customer.phone}
        open={canPay}
      />

      <RecordPaymentModal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        debtId={debtId}
        outstandingAmount={data.outstandingAmount}
      />
    </div>
  );
}
