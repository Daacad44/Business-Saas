"use client";

import type { InsightHighlight, ProductMover } from "@daljir/types";
import { TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard, type StatCardDelta } from "@/components/ui/stat-card";
import { Tabs } from "@/components/ui/tabs";
import { BarChart } from "@/features/reports/components/svg-charts";
import { formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { cn } from "@/lib/utils";
import { useInsights } from "../hooks";

const PERIODS = [7, 30, 90] as const;

/** Change against the period before, as the stat card shows it. */
function delta(value: string | null, none: string): StatCardDelta {
  if (value === null) return { value: none, direction: "neutral" };
  const number = Number(value);
  return {
    value: `${number >= 0 ? "+" : ""}${value}%`,
    direction: number > 0 ? "up" : number < 0 ? "down" : "neutral",
  };
}

function Change({ value }: { value: string | null }) {
  const t = useTranslations("intelligence");
  if (value === null) return <span className="text-xs text-muted">{t("noComparison")}</span>;
  const up = Number(value) >= 0;
  return (
    <span
      className={cn("inline-flex items-center gap-1 text-xs font-semibold", up ? "text-emerald-700" : "text-red-700")}
    >
      {up ? (
        <TrendingUp className="h-3 w-3" aria-hidden="true" />
      ) : (
        <TrendingDown className="h-3 w-3" aria-hidden="true" />
      )}
      {up ? "+" : ""}
      {value}%
    </span>
  );
}

function Highlight({ item }: { item: InsightHighlight }) {
  const t = useTranslations("intelligence");
  const tw = useTranslations("intelligence.weekday");
  const params = { ...item.params } as Record<string, string | number>;
  if (typeof params.amount === "string") params.amount = formatMoney(params.amount);
  if (typeof params.weekday === "number") params.weekday = tw(String(params.weekday));
  return (
    <li
      className={cn(
        "rounded-2xl border px-4 py-3 text-sm",
        item.tone === "good"
          ? "border-emerald-200 bg-emerald-50"
          : item.tone === "bad"
            ? "border-red-200 bg-red-50"
            : "border-line bg-paper",
      )}
    >
      {t(`highlight.${item.key}`, params)}
    </li>
  );
}

export function InsightsPage() {
  const t = useTranslations("intelligence");
  const tw = useTranslations("intelligence.weekday");
  const tc = useTranslations("common");
  const [days, setDays] = React.useState<(typeof PERIODS)[number]>(7);
  const insights = useInsights(days);

  const moverColumns: DataTableColumn<ProductMover>[] = [
    { id: "name", header: t("product"), accessor: (row) => row.name },
    { id: "now", header: t("thisPeriod"), align: "end", accessor: (row) => formatMoney(row.current) },
    { id: "then", header: t("previousPeriod"), align: "end", accessor: (row) => formatMoney(row.previous) },
    { id: "change", header: t("change"), align: "end", accessor: (row) => <Change value={row.changePercent} /> },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">{t("insightsTitle")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">{t("insightsDescription")}</p>
        </div>
        <Tabs
          label={t("period")}
          value={String(days)}
          onValueChange={(value) => setDays(Number(value) as (typeof PERIODS)[number])}
          items={PERIODS.map((value) => ({ value: String(value), label: t("lastDays", { days: value }) }))}
        />
      </div>

      {insights.isLoading ? (
        <Skeleton className="mt-6 h-64 w-full" />
      ) : insights.isError || !insights.data ? (
        <div className="mt-6">
          <ErrorState
            title={userFacingError(insights.error, tc("error"), tc("forbidden"))}
            onRetry={() => insights.refetch()}
          />
        </div>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label={t("netSales")}
              value={formatMoney(insights.data.current.netRevenue)}
              delta={delta(insights.data.changePercent.netRevenue, t("noComparison"))}
            />
            <StatCard
              label={t("grossProfit")}
              value={formatMoney(insights.data.current.grossProfit)}
              delta={delta(insights.data.changePercent.grossProfit, t("noComparison"))}
            />
            <StatCard
              label={t("transactions")}
              value={String(insights.data.current.transactions)}
              delta={delta(insights.data.changePercent.transactions, t("noComparison"))}
            />
            <StatCard
              label={t("averageBasket")}
              value={formatMoney(insights.data.current.averageBasket)}
              delta={delta(insights.data.changePercent.averageBasket, t("noComparison"))}
            />
          </div>

          <section className="mt-8">
            <h2 className="font-display text-2xl">{t("whatStandsOut")}</h2>
            <ul className="mt-3 grid gap-3 md:grid-cols-2">
              {insights.data.highlights.map((item) => (
                <Highlight key={`${item.key}-${JSON.stringify(item.params)}`} item={item} />
              ))}
            </ul>
          </section>

          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            <section>
              <h2 className="font-display text-2xl">{t("rising")}</h2>
              <div className="mt-3">
                <DataTable
                  caption={t("rising")}
                  columns={moverColumns}
                  data={insights.data.rising}
                  getRowId={(row) => row.productId}
                  emptyTitle={t("noMovers")}
                />
              </div>
            </section>
            <section>
              <h2 className="font-display text-2xl">{t("falling")}</h2>
              <div className="mt-3">
                <DataTable
                  caption={t("falling")}
                  columns={moverColumns}
                  data={insights.data.falling}
                  getRowId={(row) => row.productId}
                  emptyTitle={t("noMovers")}
                />
              </div>
            </section>
          </div>

          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            <section>
              <h2 className="font-display text-2xl">{t("byWeekday")}</h2>
              <div className="mt-3">
                <BarChart
                  ariaLabel={t("byWeekday")}
                  valueHeader={t("netSales")}
                  emptyLabel={t("noMovers")}
                  data={insights.data.byWeekday.map((value, index) => ({
                    id: String(index),
                    label: tw(String(index)),
                    value,
                    formatted: formatMoney(value),
                  }))}
                />
              </div>
            </section>
            <section>
              <h2 className="font-display text-2xl">{t("byHour")}</h2>
              <div className="mt-3">
                <BarChart
                  ariaLabel={t("byHour")}
                  valueHeader={t("netSales")}
                  emptyLabel={t("noMovers")}
                  data={insights.data.byHour
                    .map((value, hour) => ({
                      id: String(hour),
                      label: `${String(hour).padStart(2, "0")}:00`,
                      value,
                      formatted: formatMoney(value),
                    }))
                    .filter((row) => Number(row.value) > 0)}
                />
              </div>
            </section>
          </div>
          <p className="mt-6 text-sm text-muted">
            {t("moreIn")}{" "}
            <Link className="text-brand underline" href="/intelligence/stock">
              {t("stockTitle")}
            </Link>{" "}
            ·{" "}
            <Link className="text-brand underline" href="/intelligence/findings">
              {t("findingsTitle")}
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
