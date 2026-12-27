"use client";

import type { EmployeePerformanceRow } from "@daljir/types";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { StatCard } from "@/components/ui/stat-card";
import { formatMoney } from "@/lib/format";
import { useHasPermission } from "@/lib/permissions";
import { DateRangeBar, useReportDateRange } from "./date-range-bar";
import { ExportCsvButton } from "./export-button";
import { QueryPanel, ReportSectionSkeleton } from "./query-panel";
import { useEmployeePerformance } from "../hooks";
import { reportUserFacingError } from "../lib/errors";

export function EmployeesReportPage() {
  const t = useTranslations("reports");
  const tc = useTranslations("common");
  const err = (error: unknown) => reportUserFacingError(error, tc("error"), tc("forbidden"), t("validationError"));
  const canOpenEmployees = useHasPermission("employees.read");
  const { range, query, setRange, issue, isValid } = useReportDateRange();
  const report = useEmployeePerformance(query, isValid);
  const data = report.data;
  const name = (row: EmployeePerformanceRow) => row.name ?? t("noCashier");

  const columns: DataTableColumn<EmployeePerformanceRow>[] = [
    {
      id: "employee",
      header: t("employee"),
      accessor: (row) =>
        row.employeeId && canOpenEmployees ? (
          <Link className="text-brand underline" href={`/employees/${row.employeeId}`}>
            {name(row)}
          </Link>
        ) : (
          name(row)
        ),
    },
    { id: "code", header: t("employeeCode"), accessor: (row) => row.employeeCode ?? "—" },
    { id: "role", header: t("role"), accessor: (row) => row.roleName ?? "—" },
    { id: "count", header: t("transactions"), align: "end", accessor: (row) => row.transactionCount },
    { id: "sales", header: t("salesTotal"), align: "end", accessor: (row) => formatMoney(row.salesTotal) },
    { id: "discounts", header: t("discounts"), align: "end", accessor: (row) => formatMoney(row.discounts) },
    { id: "returns", header: t("returnsTotal"), align: "end", accessor: (row) => formatMoney(row.returnsTotal) },
    { id: "net", header: t("netSales"), align: "end", accessor: (row) => formatMoney(row.netSales) },
    { id: "basket", header: t("averageBasket"), align: "end", accessor: (row) => formatMoney(row.averageBasket) },
    { id: "gross", header: t("grossProfit"), align: "end", accessor: (row) => formatMoney(row.grossProfit) },
    { id: "voided", header: t("voided"), align: "end", accessor: (row) => row.voidedCount },
  ];

  return (
    <div>
      <h1 className="page-title">{t("employeesTitle")}</h1>
      <p className="mt-2 max-w-2xl text-muted">{t("employeesIntro")}</p>

      <div className="mt-6">
        <DateRangeBar range={range} onRangeChange={setRange} issue={issue} />
      </div>

      <div className="mt-6">
        <QueryPanel
          isLoading={report.isLoading}
          isError={report.isError}
          error={report.isError ? err(report.error) : undefined}
          onRetry={() => report.refetch()}
          skeleton={<ReportSectionSkeleton cards={3} />}
        >
          <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3">
            <StatCard label={t("transactions")} value={String(data?.totals.transactionCount ?? 0)} />
            <StatCard label={t("netSales")} value={formatMoney(data?.totals.netSales ?? "0.00")} />
            <StatCard label={t("grossProfit")} value={formatMoney(data?.totals.grossProfit ?? "0.00")} />
          </div>
        </QueryPanel>
      </div>

      <div className="mt-8 flex justify-end">
        <ExportCsvButton
          filename="employee-performance.csv"
          report="employee-performance"
          filters={{ startDate: range.startDate, endDate: range.endDate }}
          headers={[
            "employeeCode",
            "name",
            "role",
            "transactions",
            "salesTotal",
            "discounts",
            "returnsCount",
            "returnsTotal",
            "netSales",
            "averageBasket",
            "grossProfit",
            "voided",
          ]}
          rows={(data?.rows ?? []).map((row) => [
            row.employeeCode ?? "",
            name(row),
            row.roleName ?? "",
            String(row.transactionCount),
            row.salesTotal,
            row.discounts,
            String(row.returnsCount),
            row.returnsTotal,
            row.netSales,
            row.averageBasket,
            row.grossProfit,
            String(row.voidedCount),
          ])}
          disabled={report.isLoading || report.isError}
        />
      </div>
      <div className="mt-4">
        <DataTable
          caption={t("employeesTitle")}
          columns={columns}
          data={data?.rows ?? []}
          getRowId={(row) => row.userId ?? "none"}
          isLoading={report.isLoading}
          error={report.isError ? err(report.error) : undefined}
          onRetry={() => report.refetch()}
          emptyTitle={t("emptyEmployees")}
        />
      </div>
    </div>
  );
}
