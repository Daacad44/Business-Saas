"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FolderTree,
  Package,
  PackagePlus,
  Truck,
  Upload,
  Users,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { saveBlob } from "@/lib/api";
import { userFacingError } from "@/lib/form-resolver";
import { cn } from "@/lib/utils";
import { downloadTemplate, IMPORT_ENTITIES, type ImportEntity, type ImportIssue, type ImportJob } from "../api";
import { useCommitImport, useImportEntities, useImportHistory, usePreviewImport } from "../hooks";

const ICONS: Record<ImportEntity, LucideIcon> = {
  products: Package,
  openingStock: PackagePlus,
  customers: Users,
  suppliers: Truck,
  categories: FolderTree,
};

const ACCEPT = ".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv";
const MAX_BYTES = 5 * 1024 * 1024;

function isEntity(value: string | null): value is ImportEntity {
  return Boolean(value) && (IMPORT_ENTITIES as readonly string[]).includes(value!);
}

/** One issue in plain words; the table shows the row and column next to it. */
function useIssueText() {
  const t = useTranslations("imports");
  return React.useCallback(
    (issue: ImportIssue) => {
      const params = issue.params ?? {};
      return t(`issue.${issue.code}`, {
        value: String(params.value ?? ""),
        firstRow: String(params.firstRow ?? ""),
        max: String(params.max ?? ""),
        min: String(params.min ?? ""),
        allowed: String(params.allowed ?? ""),
        heading: String(params.heading ?? ""),
        limit: String(params.limit ?? ""),
        existing: String(params.existing ?? ""),
        adding: String(params.adding ?? ""),
      });
    },
    [t],
  );
}

export function ImportsPage() {
  const t = useTranslations("imports");
  const tc = useTranslations("common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const entities = useImportEntities();

  const allowed = React.useMemo(
    () => (entities.data ?? []).filter((info) => info.allowed).map((info) => info.entity),
    [entities.data],
  );
  const asked = searchParams.get("type");
  const entity: ImportEntity | null = isEntity(asked) && allowed.includes(asked) ? asked : (allowed[0] ?? null);

  const [job, setJob] = React.useState<ImportJob | null>(null);

  function choose(next: ImportEntity) {
    setJob(null);
    router.replace(`/imports?type=${next}`, { scroll: false });
  }

  return (
    <div>
      <PageHeader title={t("title")} description={t("intro")} />

      {entities.isLoading ? (
        <div className="mt-10 flex justify-center">
          <Spinner />
        </div>
      ) : allowed.length === 0 ? (
        <p className="mt-8 rounded-2xl border border-line bg-paper p-6 text-sm text-muted">{tc("forbidden")}</p>
      ) : (
        <>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" role="tablist" aria-label={t("chooseType")}>
            {IMPORT_ENTITIES.filter((key) => allowed.includes(key)).map((key) => {
              const Icon = ICONS[key];
              const active = key === entity;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => choose(key)}
                  className={cn(
                    "flex items-start gap-3 rounded-2xl border bg-paper p-4 text-left transition",
                    active ? "border-brand ring-2 ring-brand/20" : "border-line hover:border-brand/40",
                  )}
                >
                  <span
                    className={cn(
                      "grid h-10 w-10 shrink-0 place-items-center rounded-xl",
                      active ? "bg-brand text-paper" : "bg-canvas text-ink",
                    )}
                  >
                    <Icon className="h-5 w-5" aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="block font-semibold text-ink">{t(`entity.${key}.title`)}</span>
                    <span className="mt-0.5 block text-xs text-muted">{t(`entity.${key}.hint`)}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {entity ? <ImportFlow key={entity} entity={entity} job={job} onJob={setJob} /> : null}
        </>
      )}

      {allowed.length > 0 ? <ImportHistory /> : null}
    </div>
  );
}

function StepCard({
  number,
  title,
  description,
  done,
  children,
}: {
  number: number;
  title: string;
  description?: string;
  done?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-line bg-paper p-4 shadow-[var(--shadow-card)] sm:p-5">
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-bold",
            done ? "bg-emerald-600 text-white" : "bg-navy text-paper",
          )}
        >
          {done ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : number}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-ink">{title}</h2>
          {description ? <p className="mt-0.5 break-words text-sm text-muted">{description}</p> : null}
          {/* Phones: the content slides under the step number, so it uses the full width. */}
          <div className="-ml-11 mt-4 sm:ml-0">{children}</div>
        </div>
      </div>
    </section>
  );
}

function ImportFlow({
  entity,
  job,
  onJob,
}: {
  entity: ImportEntity;
  job: ImportJob | null;
  onJob: (job: ImportJob | null) => void;
}) {
  const t = useTranslations("imports");
  const tc = useTranslations("common");
  const locale = useLocale();
  const { toast } = useToast();
  const preview = usePreviewImport();
  const commit = useCommitImport();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [downloading, setDownloading] = React.useState<"xlsx" | "csv" | null>(null);
  const [dragging, setDragging] = React.useState(false);

  async function getTemplate(format: "xlsx" | "csv") {
    setDownloading(format);
    try {
      const { blob, fileName } = await downloadTemplate(entity, format, locale);
      saveBlob(blob, fileName);
    } catch (error) {
      toast({ variant: "error", title: userFacingError(error, tc("error"), tc("forbidden")) });
    } finally {
      setDownloading(null);
    }
  }

  function upload(file: File | undefined) {
    if (!file) return;
    if (!/\.(xlsx|csv)$/i.test(file.name)) {
      toast({ variant: "error", title: t("wrongFileType") });
      return;
    }
    if (file.size > MAX_BYTES) {
      toast({ variant: "error", title: t("fileTooBig") });
      return;
    }
    onJob(null);
    preview.mutate(
      { entity, file },
      {
        onSuccess: (checked) => onJob(checked),
        onError: (error) => toast({ variant: "error", title: userFacingError(error, tc("error"), tc("forbidden")) }),
      },
    );
  }

  function runImport() {
    if (!job) return;
    commit.mutate(job, {
      onSuccess: (done) => {
        onJob({ ...done, preview: job.preview });
        if (done.status === "IMPORTED")
          toast({ variant: "success", title: t("importedToast", { count: done.validRows }) });
        else toast({ variant: "error", title: t("changedSinceCheck") });
      },
      onError: (error) => toast({ variant: "error", title: userFacingError(error, tc("error"), tc("forbidden")) }),
    });
  }

  const imported = job?.status === "IMPORTED";

  return (
    <div className="mt-6 grid gap-4">
      <StepCard number={1} title={t("step1")} description={t(`entity.${entity}.templateHint`)}>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => getTemplate("xlsx")} disabled={downloading !== null}>
            {downloading === "xlsx" ? (
              <Spinner className="h-4 w-4" />
            ) : (
              <FileSpreadsheet className="h-4 w-4" aria-hidden />
            )}
            {t("downloadExcel")}
          </Button>
          <Button variant="secondary" onClick={() => getTemplate("csv")} disabled={downloading !== null}>
            {downloading === "csv" ? <Spinner className="h-4 w-4" /> : <Download className="h-4 w-4" aria-hidden />}
            {t("downloadCsv")}
          </Button>
        </div>
        <p className="mt-3 text-xs text-muted">{t("templateNote")}</p>
      </StepCard>

      <StepCard number={2} title={t("step2")} description={t("step2Hint")} done={Boolean(job)}>
        <label
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            upload(event.dataTransfer.files[0]);
          }}
          className={cn(
            "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-6 py-8 text-center transition",
            dragging ? "border-brand bg-brand/5" : "border-line hover:border-brand/40 hover:bg-canvas",
          )}
        >
          {preview.isPending ? <Spinner /> : <Upload className="h-7 w-7 text-brand" aria-hidden />}
          <span className="font-semibold text-ink">{preview.isPending ? t("checking") : t("dropHere")}</span>
          <span className="text-xs text-muted">{t("fileRules")}</span>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            className="sr-only"
            aria-label={t("chooseFile")}
            data-testid="import-file"
            onChange={(event) => {
              upload(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
      </StepCard>

      {job ? (
        <StepCard number={3} title={imported ? t("doneTitle") : t("step3")} description={job.fileName} done={imported}>
          <ReviewPanel job={job} />
          {imported ? (
            <ResultPanel job={job} />
          ) : (
            <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
              <Button
                onClick={runImport}
                disabled={job.status !== "VALIDATED" || commit.isPending}
                data-testid="import-commit"
              >
                {commit.isPending ? <Spinner className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" aria-hidden />}
                {t("importRows", { count: job.validRows })}
              </Button>
              <Button variant="secondary" onClick={() => inputRef.current?.click()}>
                {t("uploadFixed")}
              </Button>
              <p className="text-sm text-muted">{job.status === "INVALID" ? t("fixFirst") : t("nothingSavedYet")}</p>
            </div>
          )}
        </StepCard>
      ) : null}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "danger" | "warning" | "success" }) {
  return (
    <div className="rounded-xl border border-line bg-canvas px-3 py-2.5 sm:px-4 sm:py-3">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p
        className={cn(
          "mt-1 font-display text-xl font-bold sm:text-2xl",
          tone === "danger" && "text-red-600",
          tone === "warning" && "text-amber-600",
          tone === "success" && "text-emerald-600",
          !tone && "text-ink",
        )}
      >
        {value.toLocaleString()}
      </p>
    </div>
  );
}

function csvCell(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function ReviewPanel({ job }: { job: ImportJob }) {
  const t = useTranslations("imports");
  const issueText = useIssueText();
  const columnLabel = (column: string | null) => (column ? t(`columns.${column}`) : t("wholeFile"));
  const [tab, setTab] = React.useState<"errors" | "warnings" | "preview">(job.errorCount > 0 ? "errors" : "preview");

  function downloadReport() {
    const lines = [
      [t("row"), t("column"), t("kind"), t("problem")],
      ...job.errors.map((issue) => [
        String(issue.row || "—"),
        columnLabel(issue.column),
        t("kindError"),
        issueText(issue),
      ]),
      ...job.warnings.map((issue) => [
        String(issue.row || "—"),
        columnLabel(issue.column),
        t("kindWarning"),
        issueText(issue),
      ]),
    ];
    const text = "\uFEFF" + lines.map((line) => line.map(csvCell).join(",")).join("\r\n");
    saveBlob(
      new Blob([text], { type: "text/csv;charset=utf-8" }),
      job.fileName.replace(/\.(xlsx|csv)$/i, "") + "-errors.csv",
    );
  }

  const issueColumns: DataTableColumn<ImportIssue & { id: string }>[] = [
    { id: "row", header: t("row"), accessor: (issue) => (issue.row ? issue.row : "—"), className: "w-20 tabular-nums" },
    { id: "column", header: t("column"), accessor: (issue) => columnLabel(issue.column), className: "w-48" },
    { id: "problem", header: t("problem"), accessor: (issue) => issueText(issue) },
  ];
  const withIds = (issues: ImportIssue[]) => issues.map((issue, index) => ({ ...issue, id: String(index) }));

  const previewRows = job.preview ?? [];
  const shownKeys = previewRows.length
    ? Object.keys(previewRows[0]!.values).filter((key) => previewRows.some((row) => row.values[key] !== null))
    : [];
  const previewColumns: DataTableColumn<(typeof previewRows)[number]>[] = [
    {
      id: "row",
      header: t("row"),
      accessor: (row) =>
        row.ok ? (
          <span className="tabular-nums">{row.row}</span>
        ) : (
          <span className="inline-flex items-center gap-1 tabular-nums text-red-600">
            <XCircle className="h-3.5 w-3.5" aria-label={t("kindError")} />
            {row.row}
          </span>
        ),
    },
    ...shownKeys.map((key) => ({
      id: key,
      header: t(`columns.${key}`),
      accessor: (row: (typeof previewRows)[number]) => {
        const value = row.values[key];
        if (value === null || value === "NONE") return "—";
        if (value === "true") return t("yes");
        if (value === "false") return t("no");
        return value;
      },
    })),
  ];

  const tabs = [
    { key: "errors" as const, label: t("errorsTab", { count: job.errorCount }), show: job.errorCount > 0 },
    { key: "warnings" as const, label: t("warningsTab", { count: job.warningCount }), show: job.warningCount > 0 },
    { key: "preview" as const, label: t("previewTab"), show: previewRows.length > 0 },
  ].filter((item) => item.show);

  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t("totalRows")} value={job.totalRows} />
        <Stat label={t("readyRows")} value={job.validRows} tone="success" />
        <Stat label={t("errors")} value={job.errorCount} tone={job.errorCount ? "danger" : undefined} />
        <Stat label={t("warnings")} value={job.warningCount} tone={job.warningCount ? "warning" : undefined} />
      </div>

      {job.errorCount > 0 ? (
        <div
          className="mt-4 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          role="alert"
        >
          <XCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <p>{t("hasErrors", { count: job.errorCount })}</p>
        </div>
      ) : job.status === "VALIDATED" ? (
        <div className="mt-4 flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <p>{t("allGood", { count: job.validRows })}</p>
        </div>
      ) : null}
      {job.warningCount > 0 && job.errorCount === 0 && job.status !== "IMPORTED" ? (
        <div className="mt-3 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <p>{t("checkWarnings")}</p>
        </div>
      ) : null}

      {tabs.length ? (
        <div className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1 rounded-xl bg-canvas p-1" role="tablist">
              {tabs.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.key}
                  onClick={() => setTab(item.key)}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-sm font-semibold transition",
                    tab === item.key ? "bg-paper text-ink shadow-sm" : "text-muted hover:text-ink",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {job.errorCount + job.warningCount > 0 ? (
              <Button variant="ghost" size="sm" onClick={downloadReport}>
                <Download className="h-4 w-4" aria-hidden />
                {t("downloadReport")}
              </Button>
            ) : null}
          </div>
          <div className="mt-3">
            {tab === "errors" ? (
              <DataTable
                columns={issueColumns}
                data={withIds(job.errors)}
                getRowId={(row) => row.id}
                caption={t("errors")}
              />
            ) : tab === "warnings" ? (
              <DataTable
                columns={issueColumns}
                data={withIds(job.warnings)}
                getRowId={(row) => row.id}
                caption={t("warnings")}
              />
            ) : (
              <DataTable
                columns={previewColumns}
                data={previewRows}
                getRowId={(row) => String(row.row)}
                caption={t("previewTab")}
              />
            )}
          </div>
          {(tab === "errors" && job.errorCount > job.errors.length) ||
          (tab === "warnings" && job.warningCount > job.warnings.length) ? (
            <p className="mt-2 text-xs text-muted">{t("moreIssues")}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ResultPanel({ job }: { job: ImportJob }) {
  const t = useTranslations("imports");
  const result = job.result ?? {};
  const parts = Object.entries(result)
    .filter(([, value]) => typeof value === "number" && value > 0)
    .map(([key, value]) => t(`result.${key}`, { count: value }));
  return (
    <div
      className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"
      data-testid="import-result"
    >
      <p className="font-semibold">{t("doneBody", { count: job.validRows })}</p>
      {parts.length ? <p className="mt-1">{parts.join(" · ")}</p> : null}
    </div>
  );
}

const STATUS_VARIANT = {
  VALIDATED: "info",
  INVALID: "danger",
  IMPORTING: "warning",
  IMPORTED: "success",
} as const;

function ImportHistory() {
  const t = useTranslations("imports");
  const [page, setPage] = React.useState(1);
  const history = useImportHistory(page);
  const columns: DataTableColumn<ImportJob>[] = [
    {
      id: "fileName",
      header: t("file"),
      accessor: (job) => <span className="font-medium text-ink">{job.fileName}</span>,
    },
    { id: "entity", header: t("type"), accessor: (job) => t(`entity.${job.entity}.title`) },
    { id: "rows", header: t("rows"), align: "end", accessor: (job) => job.totalRows },
    { id: "errors", header: t("errors"), align: "end", accessor: (job) => job.errorCount },
    {
      id: "status",
      header: t("status"),
      align: "center",
      accessor: (job) => <Badge variant={STATUS_VARIANT[job.status]}>{t(`statusLabel.${job.status}`)}</Badge>,
    },
    { id: "createdAt", header: t("when"), accessor: (job) => new Date(job.createdAt).toLocaleString() },
  ];
  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold text-ink">{t("history")}</h2>
      <DataTable
        className="mt-3"
        columns={columns}
        data={history.data?.data ?? []}
        getRowId={(job) => job.id}
        caption={t("history")}
        isLoading={history.isLoading}
        emptyTitle={t("historyEmpty")}
      />
      {history.data && history.data.meta.totalPages > 1 ? (
        <Pagination
          className="mt-3"
          page={page}
          pageSize={history.data.meta.pageSize}
          totalItems={history.data.meta.total}
          onPageChange={setPage}
        />
      ) : null}
    </section>
  );
}
