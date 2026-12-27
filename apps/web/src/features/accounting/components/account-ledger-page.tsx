"use client";

import type { GeneralLedgerLine } from "@daljir/types";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { StatCard } from "@/components/ui/stat-card";
import { formatDate, formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useAccountLedger } from "../hooks";
import { Amount, monthToDate, PageHeader, RangeFields, SourceLabel } from "./shared";

export function AccountLedgerPage({ accountId }: { accountId: string }) {
  const t = useTranslations("accounting");
  const tc = useTranslations("common");
  const [range, setRange] = React.useState(monthToDate);
  const ledger = useAccountLedger(accountId, range);
  const data = ledger.data;
  const lines = React.useMemo(
    () => (data?.lines ?? []).map((line, index) => ({ ...line, key: String(index) })),
    [data],
  );

  const columns: DataTableColumn<GeneralLedgerLine & { key: string }>[] = [
    { id: "date", header: t("date"), accessor: (row) => formatDate(row.date) },
    {
      id: "entry",
      header: t("entry"),
      accessor: (row) => (
        <Link className="text-brand underline" href={`/accounting/journals/${row.entryId}`}>
          {row.entryNumber ?? "—"}
        </Link>
      ),
    },
    { id: "source", header: t("sourceLabel"), accessor: (row) => <SourceLabel source={row.source} /> },
    { id: "memo", header: t("memo"), accessor: (row) => row.description ?? row.memo ?? "—" },
    { id: "debit", header: t("debit"), align: "end", accessor: (row) => <Amount value={row.debit} /> },
    { id: "credit", header: t("credit"), align: "end", accessor: (row) => <Amount value={row.credit} /> },
    { id: "balance", header: t("runningBalance"), align: "end", accessor: (row) => formatMoney(row.balance) },
  ];

  return (
    <div>
      <Link href="/accounting/accounts" className="text-sm text-muted hover:text-ink">
        ← {t("chartTitle")}
      </Link>
      <PageHeader
        title={data ? `${data.account.code} ${data.account.name}` : t("generalLedger")}
        description={data ? t(`accountType.${data.account.type}`) : undefined}
      >
        <RangeFields from={range.from} to={range.to} onChange={setRange} />
      </PageHeader>
      <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2">
        <StatCard label={t("openingBalance")} value={data ? formatMoney(data.openingBalance) : "—"} />
        <StatCard label={t("closingBalance")} value={data ? formatMoney(data.closingBalance) : "—"} />
      </div>
      <div className="mt-6">
        <DataTable
          caption={t("generalLedger")}
          columns={columns}
          data={lines}
          getRowId={(row) => row.key}
          isLoading={ledger.isLoading}
          error={ledger.isError ? userFacingError(ledger.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => ledger.refetch()}
          emptyTitle={t("noMovement")}
        />
      </div>
    </div>
  );
}
