"use client";

import type { JournalLineSummary } from "@daljir/types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useDeleteJournal, useJournal, usePostJournal, useReverseJournal } from "../hooks";
import { Amount, PageHeader, SourceLabel, StatusBadge } from "./shared";

type Action = "post" | "reverse" | "delete";

/** Entries made from documents are corrected at the document, so only these can be reversed by hand. */
const REVERSIBLE = new Set([
  "MANUAL",
  "SALE",
  "SALE_RETURN",
  "CUSTOMER_PAYMENT",
  "CUSTOMER_REFUND",
  "PURCHASE",
  "PURCHASE_RETURN",
  "SUPPLIER_PAYMENT",
  "SUPPLIER_INVOICE",
  "STOCK_MOVEMENT",
]);

export function JournalDetailPage({ entryId }: { entryId: string }) {
  const t = useTranslations("accounting");
  const tc = useTranslations("common");
  const router = useRouter();
  const { toast } = useToast();
  const canManage = useHasPermission("accounting.manage");
  const entry = useJournal(entryId);
  const post = usePostJournal();
  const reverse = useReverseJournal();
  const remove = useDeleteJournal();
  const [action, setAction] = React.useState<Action | null>(null);

  if (entry.isLoading) return <Skeleton className="h-64 w-full" />;
  if (entry.isError || !entry.data) {
    return (
      <ErrorState title={userFacingError(entry.error, tc("error"), tc("forbidden"))} onRetry={() => entry.refetch()} />
    );
  }
  const data = entry.data;

  async function confirm() {
    try {
      if (action === "post") {
        await post.mutateAsync(data.id);
        toast({ title: t("posted"), variant: "success" });
      } else if (action === "reverse") {
        const reversal = await reverse.mutateAsync({ id: data.id });
        toast({ title: t("reversed"), variant: "success" });
        router.push(`/accounting/journals/${reversal.id}`);
      } else if (action === "delete") {
        await remove.mutateAsync(data.id);
        toast({ title: t("draftDeleted"), variant: "success" });
        router.push("/accounting/journals");
      }
      setAction(null);
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<JournalLineSummary>[] = [
    {
      id: "account",
      header: t("account"),
      accessor: (row) => (
        <Link className="text-brand underline" href={`/accounting/accounts/${row.accountId}`}>
          {row.accountCode} {row.accountName}
        </Link>
      ),
    },
    { id: "description", header: t("lineDescription"), accessor: (row) => row.description ?? "—" },
    { id: "debit", header: t("debit"), align: "end", accessor: (row) => <Amount value={row.debit} /> },
    { id: "credit", header: t("credit"), align: "end", accessor: (row) => <Amount value={row.credit} /> },
  ];

  const canReverse =
    canManage && data.status === "POSTED" && !data.reversedById && !data.reversesId && REVERSIBLE.has(data.source);
  const pending = post.isPending || reverse.isPending || remove.isPending;

  return (
    <div>
      <Link href="/accounting/journals" className="text-sm text-muted hover:text-ink">
        ← {t("journalsTitle")}
      </Link>
      <PageHeader title={data.entryNumber ?? t("draft")} description={data.memo ?? undefined}>
        {canManage && data.status === "DRAFT" ? (
          <>
            <Button variant="ghost" onClick={() => setAction("delete")}>
              {tc("delete")}
            </Button>
            <Button variant="secondary" onClick={() => router.push(`/accounting/journals/${data.id}/edit`)}>
              {tc("edit")}
            </Button>
            <Button onClick={() => setAction("post")}>{t("post")}</Button>
          </>
        ) : null}
        {canReverse ? (
          <Button variant="secondary" onClick={() => setAction("reverse")}>
            {t("reverse")}
          </Button>
        ) : null}
      </PageHeader>

      <dl className="mt-6 grid gap-4 rounded-2xl border border-line bg-paper p-5 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted">{t("statusLabel")}</dt>
          <dd className="mt-1">
            <StatusBadge status={data.status} />
          </dd>
        </div>
        <div>
          <dt className="text-muted">{t("date")}</dt>
          <dd className="mt-1">{formatDate(data.entryDate)}</dd>
        </div>
        <div>
          <dt className="text-muted">{t("sourceLabel")}</dt>
          <dd className="mt-1">
            <SourceLabel source={data.source} />
          </dd>
        </div>
        <div>
          <dt className="text-muted">{t("period")}</dt>
          <dd className="mt-1">{data.periodName ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-muted">{t("postedAt")}</dt>
          <dd className="mt-1">{data.postedAt ? formatDateTime(data.postedAt) : "—"}</dd>
        </div>
        <div>
          <dt className="text-muted">{t("createdBy")}</dt>
          <dd className="mt-1">{data.createdByName ?? t("automatic")}</dd>
        </div>
      </dl>

      {data.reversesId ? (
        <p className="mt-4 text-sm">
          {t("reversesNote")}{" "}
          <Link className="text-brand underline" href={`/accounting/journals/${data.reversesId}`}>
            {t("viewOriginal")}
          </Link>
        </p>
      ) : null}
      {data.reversedById ? (
        <p className="mt-4 text-sm">
          {t("reversedNote")}{" "}
          <Link className="text-brand underline" href={`/accounting/journals/${data.reversedById}`}>
            {t("viewReversal")}
          </Link>
        </p>
      ) : null}

      <div className="mt-6">
        <DataTable caption={t("lines")} columns={columns} data={data.lines} getRowId={(row) => row.id} />
        <div className="mt-3 flex justify-end gap-8 px-4 text-sm font-semibold tabular-nums">
          <span>
            {t("debit")}: {formatMoney(data.totalDebit)}
          </span>
          <span>
            {t("credit")}: {formatMoney(data.totalCredit)}
          </span>
        </div>
      </div>

      <ConfirmDialog
        open={action !== null}
        onClose={() => setAction(null)}
        onConfirm={confirm}
        pending={pending}
        destructive={action === "delete"}
        title={action ? t(`confirm.${action}.title`) : ""}
        description={action ? t(`confirm.${action}.description`) : ""}
        confirmLabel={action ? t(`confirm.${action}.label`) : undefined}
      />
    </div>
  );
}
