"use client";

import type { FindingSummary } from "@daljir/types";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { useToast } from "@/components/ui/toast";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useFindings, useReviewFinding, useScanFindings } from "../hooks";

const KINDS = [
  "REVENUE_SPIKE",
  "REVENUE_DROP",
  "HIGH_DISCOUNT",
  "BELOW_COST_SALE",
  "VOID_SPIKE",
  "LARGE_ADJUSTMENT",
  "CASH_VARIANCE",
];
const SEVERITY = { HIGH: "danger", MEDIUM: "warning", LOW: "info" } as const;

/** Money fields in a finding's figures. */
const MONEY = new Set([
  "actual",
  "typical",
  "low",
  "high",
  "discount",
  "before",
  "loss",
  "value",
  "variance",
  "expected",
]);

function Explain({ row }: { row: FindingSummary }) {
  const t = useTranslations("intelligence.finding");
  const params = Object.fromEntries(
    Object.entries(row.metrics).map(([key, value]) => [
      key,
      MONEY.has(key) && value !== null ? formatMoney(String(value)) : (value ?? ""),
    ]),
  ) as Record<string, string | number>;
  return <span>{t(`detail.${row.kind}`, params)}</span>;
}

function ReviewModal({
  row,
  status,
  onClose,
}: {
  row: FindingSummary;
  status: "DISMISSED" | "RESOLVED";
  onClose: () => void;
}) {
  const t = useTranslations("intelligence");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const review = useReviewFinding();
  const [note, setNote] = React.useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    try {
      await review.mutateAsync({ id: row.id, status, note: note.trim() || undefined });
      toast({ title: t("reviewed"), variant: "success" });
      onClose();
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t(status === "DISMISSED" ? "dismissTitle" : "resolveTitle")}
      preventClose={review.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={review.isPending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="review-form" disabled={review.isPending}>
            {t(status === "DISMISSED" ? "dismiss" : "resolve")}
          </Button>
        </>
      }
    >
      <form id="review-form" className="space-y-4" onSubmit={submit}>
        <p className="text-sm">
          <Explain row={row} />
        </p>
        <TextField
          label={t("note")}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t("notePlaceholder")}
        />
      </form>
    </Modal>
  );
}

export function FindingsPage() {
  const t = useTranslations("intelligence");
  const tk = useTranslations("intelligence.finding");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const [status, setStatus] = React.useState("OPEN");
  const [kind, setKind] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const findings = useFindings({ status: status || undefined, kind: kind || undefined, page, pageSize });
  const scan = useScanFindings();
  const [reviewing, setReviewing] = React.useState<{ row: FindingSummary; status: "DISMISSED" | "RESOLVED" } | null>(
    null,
  );

  async function scanNow() {
    try {
      const result = await scan.mutateAsync();
      toast({ title: t("scanned", { count: result.created }), variant: "success" });
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<FindingSummary>[] = [
    { id: "day", header: t("day"), accessor: (row) => formatDate(row.day) },
    {
      id: "what",
      header: t("what"),
      accessor: (row) => (
        <div>
          <p className="font-medium">{tk(`kind.${row.kind}`)}</p>
          <p className="text-sm text-muted">
            <Explain row={row} />
          </p>
        </div>
      ),
    },
    { id: "branch", header: t("branch"), accessor: (row) => row.branchName ?? "—" },
    {
      id: "severity",
      header: t("severity"),
      accessor: (row) => <Badge variant={SEVERITY[row.severity]}>{t(`severityLevel.${row.severity}`)}</Badge>,
    },
    {
      id: "review",
      header: t("review"),
      accessor: (row) =>
        row.status === "OPEN" ? (
          <span className="text-muted">{t("statusLevel.OPEN")}</span>
        ) : (
          <div className="text-xs">
            <p>{t(`statusLevel.${row.status}`)}</p>
            <p className="text-muted">
              {row.reviewedByName} · {row.reviewedAt ? formatDateTime(row.reviewedAt) : ""}
            </p>
            {row.note ? <p className="italic">“{row.note}”</p> : null}
          </div>
        ),
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl">{t("findingsTitle")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">{t("findingsDescription")}</p>
        </div>
        <Button variant="secondary" onClick={scanNow} disabled={scan.isPending}>
          {t("scanNow")}
        </Button>
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        <SelectField
          label={t("review")}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t("all")}</option>
          {(["OPEN", "DISMISSED", "RESOLVED"] as const).map((value) => (
            <option key={value} value={value}>
              {t(`statusLevel.${value}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t("what")}
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t("all")}</option>
          {KINDS.map((value) => (
            <option key={value} value={value}>
              {tk(`kind.${value}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="mt-4 space-y-4">
        <DataTable
          caption={t("findingsTitle")}
          columns={columns}
          data={findings.data?.data ?? []}
          getRowId={(row) => row.id}
          isLoading={findings.isLoading}
          error={findings.isError ? userFacingError(findings.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => findings.refetch()}
          emptyTitle={t("noFindings")}
          emptyDescription={t("noFindingsDescription")}
          rowActions={(row) =>
            row.status === "OPEN" ? (
              <div className="flex justify-end gap-1">
                <Button size="sm" variant="secondary" onClick={() => setReviewing({ row, status: "RESOLVED" })}>
                  {t("resolve")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setReviewing({ row, status: "DISMISSED" })}>
                  {t("dismiss")}
                </Button>
              </div>
            ) : null
          }
        />
        <Pagination
          page={page}
          pageSize={pageSize}
          totalItems={findings.data?.meta.total ?? 0}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      </div>
      {reviewing ? (
        <ReviewModal row={reviewing.row} status={reviewing.status} onClose={() => setReviewing(null)} />
      ) : null}
    </div>
  );
}
