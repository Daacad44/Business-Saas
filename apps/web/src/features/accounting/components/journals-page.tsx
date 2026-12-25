"use client";

import type { JournalEntryDetail } from "@daljir/types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { SelectField } from "@/components/ui/form-field";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { useToast } from "@/components/ui/toast";
import { formatDate, formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useJournals, useSyncLedger } from "../hooks";
import { JOURNAL_SOURCES, PageHeader, SourceLabel, StatusBadge } from "./shared";

export function JournalsPage() {
  const t = useTranslations("accounting");
  const tc = useTranslations("common");
  const router = useRouter();
  const { toast } = useToast();
  const canManage = useHasPermission("accounting.manage");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [status, setStatus] = React.useState("");
  const [source, setSource] = React.useState("");
  const [search, setSearch] = React.useState("");
  const journals = useJournals({
    page,
    pageSize,
    status: status || undefined,
    source: source || undefined,
    search: search || undefined,
  });
  const sync = useSyncLedger();

  async function runSync() {
    try {
      const result = await sync.mutateAsync();
      toast({ title: t("synced", { posted: result.posted, reversed: result.reversed }), variant: "success" });
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<JournalEntryDetail>[] = [
    {
      id: "number",
      header: t("entry"),
      accessor: (row) => (
        <Link className="text-brand underline" href={`/accounting/journals/${row.id}`}>
          {row.entryNumber ?? t("draft")}
        </Link>
      ),
    },
    { id: "date", header: t("date"), accessor: (row) => formatDate(row.entryDate) },
    { id: "source", header: t("sourceLabel"), accessor: (row) => <SourceLabel source={row.source} /> },
    { id: "memo", header: t("memo"), accessor: (row) => row.memo ?? "—" },
    { id: "amount", header: t("amount"), align: "end", accessor: (row) => formatMoney(row.totalDebit) },
    { id: "status", header: t("statusLabel"), accessor: (row) => <StatusBadge status={row.status} /> },
  ];

  const reset =
    <T,>(setter: (value: T) => void) =>
    (value: T) => {
      setter(value);
      setPage(1);
    };

  return (
    <div>
      <PageHeader title={t("journalsTitle")} description={t("journalsDescription")}>
        <Button variant="secondary" onClick={runSync} disabled={sync.isPending}>
          {t("syncNow")}
        </Button>
        {canManage ? <Button onClick={() => router.push("/accounting/journals/new")}>{t("newJournal")}</Button> : null}
      </PageHeader>
      <div className="mt-6 flex flex-wrap items-end gap-3">
        <SearchInput
          value={search}
          onValueChange={reset(setSearch)}
          label={t("searchJournals")}
          placeholder={t("searchJournals")}
          className="w-full max-w-xs"
        />
        <SelectField label={t("statusLabel")} value={status} onChange={(event) => reset(setStatus)(event.target.value)}>
          <option value="">{t("all")}</option>
          <option value="POSTED">{t("journalStatus.POSTED")}</option>
          <option value="DRAFT">{t("journalStatus.DRAFT")}</option>
        </SelectField>
        <SelectField label={t("sourceLabel")} value={source} onChange={(event) => reset(setSource)(event.target.value)}>
          <option value="">{t("all")}</option>
          {JOURNAL_SOURCES.map((value) => (
            <option key={value} value={value}>
              {t(`source.${value}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="mt-4 space-y-4">
        <DataTable
          caption={t("journalsTitle")}
          columns={columns}
          data={journals.data?.data ?? []}
          getRowId={(row) => row.id}
          isLoading={journals.isLoading}
          error={journals.isError ? userFacingError(journals.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => journals.refetch()}
          emptyTitle={t("noJournals")}
          emptyDescription={t("noJournalsDescription")}
        />
        <Pagination
          page={page}
          pageSize={pageSize}
          totalItems={journals.data?.meta.total ?? 0}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      </div>
    </div>
  );
}
