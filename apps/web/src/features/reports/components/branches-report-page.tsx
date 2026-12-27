"use client";

import type { BranchComparisonRow } from "@daljir/types";
import { useTranslations } from "next-intl";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { StatCard } from "@/components/ui/stat-card";
import { formatMoney } from "@/lib/format";
import { DateRangeBar, useReportDateRange } from "./date-range-bar";
import { ExportCsvButton } from "./export-button";
import { ChartSkeleton, QueryPanel, ReportSectionSkeleton } from "./query-panel";
import { BarChart, patternForIndex } from "./svg-charts";
import { useBranchComparison } from "../hooks";
import { reportUserFacingError } from "../lib/errors";

export function BranchesReportPage() {
  const t = useTranslations("reports");
  const tc = useTranslations("common");
  const err = (error: unknown) => reportUserFacingError(error, tc("error"), tc("forbidden"), t("validationError"));
  const { range, query, setRange, issue, isValid } = useReportDateRange();
  const report = useBranchComparison(query, isValid);
  const data = report.data;

  const columns: DataTableColumn<BranchComparisonRow>[] = [
    { id: "branch", header: t("branch"), accessor: (row) => `${row.branchName} (${row.branchCode})` },
    { id: "count", header: t("transactions"), align: "end", accessor: (row) => row.transactionCount },
    { id: "sales", header: t("salesTotal"), align: "end", accessor: (row) => formatMoney(row.salesTotal) },
    { id: "returns", header: t("returnsTotal"), align: "end", accessor: (row) => formatMoney(row.returnsTotal) },
    { id: "net", header: t("netSales"), align: "end", accessor: (row) => formatMoney(row.netSales) },
    { id: "basket", header: t("averageBasket"), align: "end", accessor: (row) => formatMoney(row.averageBasket) },
    { id: "gross", header: t("grossProfit"), align: "end", accessor: (row) => formatMoney(row.grossProfit) },
    { id: "margin", header: t("margin"), align: "end", accessor: (row) => `${row.marginPercent}%` },
    { id: "expenses", header: t("expensesLabel"), align: "end", accessor: (row) => formatMoney(row.expenses) },
    {
      id: "operating",
      header: t("operatingProfit"),
      align: "end",
      accessor: (row) => formatMoney(row.operatingProfit),
    },
  ];

  return (
    <div>
      <h1 className="page-title">{t("branchesTitle")}</h1>
      <p className="mt-2 max-w-2xl text-muted">{t("branchesIntro")}</p>

      <div className="mt-6">
        <DateRangeBar range={range} onRangeChange={setRange} issue={issue} />
      </div>

      <div className="mt-6">
        <QueryPanel
          isLoading={report.isLoading}
          isError={report.isError}
          error={report.isError ? err(report.error) : undefined}
          onRetry={() => report.refetch()}
          skeleton={<ReportSectionSkeleton cards={4} />}
        >
          <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label={t("netSales")} value={formatMoney(data?.totals.netSales ?? "0.00")} />
            <StatCard label={t("grossProfit")} value={formatMoney(data?.totals.grossProfit ?? "0.00")} />
            <StatCard label={t("expensesLabel")} value={formatMoney(data?.totals.expenses ?? "0.00")} />
            <StatCard label={t("operatingProfit")} value={formatMoney(data?.totals.operatingProfit ?? "0.00")} />
          </div>
        </QueryPanel>
      </div>

      <section className="mt-8">
        <h2 className="font-display text-2xl">{t("netSalesByBranch")}</h2>
        <div className="mt-4">
          {report.isLoading ? (
            <ChartSkeleton />
          ) : (
            <BarChart
              ariaLabel={t("netSalesByBranch")}
              valueHeader={t("netSales")}
              emptyLabel={t("emptyBranches")}
              signed
              data={(data?.rows ?? []).map((row, index) => ({
                id: row.branchId,
                label: row.branchName,
                value: row.netSales,
                formatted: formatMoney(row.netSales),
                pattern: patternForIndex(index),
              }))}
            />
          )}
        </div>
      </section>

      <div className="mt-8 flex justify-end">
        <ExportCsvButton
          filename="branch-comparison.csv"
          report="branch-comparison"
          filters={{ startDate: range.startDate, endDate: range.endDate }}
          headers={[
            "branchCode",
            "branchName",
            "transactions",
            "salesTotal",
            "returnsTotal",
            "netSales",
            "averageBasket",
            "revenue",
            "grossProfit",
            "marginPercent",
            "expenses",
            "operatingProfit",
          ]}
          rows={(data?.rows ?? []).map((row) => [
            row.branchCode,
            row.branchName,
            String(row.transactionCount),
            row.salesTotal,
            row.returnsTotal,
            row.netSales,
            row.averageBasket,
            row.revenue,
            row.grossProfit,
            row.marginPercent,
            row.expenses,
            row.operatingProfit,
          ])}
          disabled={report.isLoading || report.isError}
        />
      </div>
      <div className="mt-4">
        <DataTable
          caption={t("branchesTitle")}
          columns={columns}
          data={data?.rows ?? []}
          getRowId={(row) => row.branchId}
          isLoading={report.isLoading}
          error={report.isError ? err(report.error) : undefined}
          onRetry={() => report.refetch()}
          emptyTitle={t("emptyBranches")}
        />
        {data && Number(data.totals.unassignedExpenses) > 0 ? (
          <p className="mt-3 text-sm text-muted">
            {t("unassignedExpensesNote", { amount: formatMoney(data.totals.unassignedExpenses) })}
          </p>
        ) : null}
      </div>
    </div>
  );
}
