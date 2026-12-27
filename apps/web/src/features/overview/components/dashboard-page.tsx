"use client";

import type { DashboardOverview } from "@daljir/types";
import { AlertTriangle, ArrowRight, CalendarDays, Monitor, Package, ShoppingCart, Truck, UserPlus } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { AreaChart, CHART_COLORS, DonutChart } from "@/components/ui/charts";
import { ErrorState } from "@/components/ui/error-state";
import { Card } from "@/components/ui/form";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { getSession } from "@/lib/auth";
import { formatCompactMoney, formatMoney, formatQuantity } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { useDashboardOverview } from "../hooks";
import { KpiCard } from "./kpi-cards";

const PERIODS = [7, 30, 90] as const;

/** "5 minutes ago", in the page's language (browsers do not all carry Somali). */
function useAgo() {
  const t = useTranslations("overview.ago");
  return (iso: string) => {
    const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
    if (minutes < 1) return t("now");
    if (minutes < 60) return t("minutes", { count: minutes });
    const hours = Math.round(minutes / 60);
    if (hours < 24) return t("hours", { count: hours });
    return t("days", { count: Math.round(hours / 24) });
  };
}

function ProductThumb({ url, name }: { url: string | null; name: string }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element -- product photos live on arbitrary https hosts
    <img src={url} alt="" className="h-11 w-11 shrink-0 rounded-xl border border-line object-cover" />
  ) : (
    <span
      aria-hidden="true"
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-canvas text-sm font-bold text-brand"
    >
      {name.slice(0, 1).toUpperCase() || <Package className="h-5 w-5" />}
    </span>
  );
}

function Panel({
  title,
  href,
  viewAll,
  children,
  className,
  action,
}: {
  title: string;
  href?: string;
  viewAll?: string;
  children: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
}) {
  return (
    <Card className={cn("flex flex-col", className)}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold">{title}</h2>
        {action}
        {href && viewAll ? (
          <Link href={href} className="inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline">
            {viewAll}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
      {children}
    </Card>
  );
}

const RECENT_ICON = { sale: ShoppingCart, purchase: Truck, customer: UserPlus } as const;
const RECENT_TONE = {
  sale: "bg-emerald-50 text-emerald-600",
  purchase: "bg-blue-50 text-brand",
  customer: "bg-violet-50 text-violet-600",
} as const;
const RECENT_HREF = {
  sale: (id: string) => `/sales/${id}`,
  purchase: (id: string) => `/purchases/${id}`,
  customer: (id: string) => `/customers/${id}`,
} as const;

function DashboardBody({ data, days }: { data: DashboardOverview; days: number }) {
  const t = useTranslations("overview");
  const locale = useLocale();
  const canPos = useHasPermission("sales.create");
  const ago = useAgo();
  const dayLabel = (day: string) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(locale === "so" ? "so-SO" : "en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  const categoryTotal = data.salesByCategory.reduce((sum, row) => sum + Number(row.amount), 0);

  return (
    <>
      <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {data.kpis.map((kpi) => (
          <KpiCard key={kpi.key} kpi={kpi} />
        ))}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel title={t("salesChart", { days })}>
          <AreaChart
            title={t("salesChart", { days })}
            labels={data.dailySales.map((row) => row.day)}
            formatLabel={dayLabel}
            formatValue={(value) => formatMoney(value.toFixed(2))}
            formatAxis={(value) => formatCompactMoney(value)}
            series={[
              {
                key: "sales",
                label: t("series.sales"),
                color: CHART_COLORS[0]!,
                values: data.dailySales.map((row) => Number(row.sales)),
              },
              {
                key: "profit",
                label: t("series.profit"),
                color: CHART_COLORS[4]!,
                values: data.dailySales.map((row) => Number(row.profit)),
              },
            ]}
          />
        </Panel>
        <Panel title={t("byCategory")}>
          {data.salesByCategory.length ? (
            <DonutChart
              title={t("byCategory")}
              total={formatCompactMoney(categoryTotal)}
              centerLabel={t("totalSales")}
              slices={data.salesByCategory.map((row, index) => ({
                label:
                  row.name ||
                  t(
                    index === data.salesByCategory.length - 1 && data.salesByCategory.length > 4
                      ? "otherCategories"
                      : "noCategory",
                  ),
                value: Number(row.amount),
                color: CHART_COLORS[index % CHART_COLORS.length]!,
              }))}
            />
          ) : (
            <p className="py-10 text-center text-sm text-muted">{t("noSalesYet")}</p>
          )}
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Panel title={t("lowStock")} href="/reports/inventory" viewAll={t("viewAll")}>
          {data.lowStock.length ? (
            <ul className="divide-y divide-line">
              {data.lowStock.map((row) => (
                <li key={`${row.productId}-${row.name}`} className="flex items-center gap-3 py-2.5">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                  <ProductThumb url={row.imageUrl} name={row.name} />
                  <Link href={`/inventory/products/${row.productId}`} className="min-w-0 flex-1 hover:underline">
                    <span className="block truncate text-sm font-semibold">{row.name}</span>
                    {row.sku ? <span className="block truncate text-xs text-muted">SKU: {row.sku}</span> : null}
                  </Link>
                  <span className="rounded-lg bg-red-50 px-2 py-1 text-xs font-bold text-red-700">
                    {t("units", { quantity: formatQuantity(row.quantity) })}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-8 text-center text-sm text-muted">{t("stockHealthy")}</p>
          )}
        </Panel>

        <Panel title={t("topSelling")} href="/reports/sales" viewAll={t("viewAll")}>
          {data.topSelling.length ? (
            <ol className="divide-y divide-line">
              {data.topSelling.map((row, index) => (
                <li key={row.productId} className="flex items-center gap-3 py-2.5">
                  <span
                    className={cn(
                      "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                      index === 0
                        ? "bg-amber-100 text-amber-700"
                        : index === 1
                          ? "bg-slate-200 text-slate-700"
                          : index === 2
                            ? "bg-orange-100 text-orange-700"
                            : "bg-canvas text-muted",
                    )}
                  >
                    {index + 1}
                  </span>
                  <ProductThumb url={row.imageUrl} name={row.name} />
                  <Link
                    href={`/inventory/products/${row.productId}`}
                    className="min-w-0 flex-1 truncate text-sm font-semibold hover:underline"
                  >
                    {row.name}
                  </Link>
                  <span className="text-right text-sm">
                    <span className="block font-semibold">{t("sold", { quantity: formatQuantity(row.quantity) })}</span>
                    <span className="block text-xs text-muted">{formatMoney(row.revenue)}</span>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="py-8 text-center text-sm text-muted">{t("noSalesYet")}</p>
          )}
        </Panel>

        <Panel title={t("recent")}>
          {data.recent.length ? (
            <ul className="divide-y divide-line">
              {data.recent.map((row) => {
                const Icon = RECENT_ICON[row.type];
                return (
                  <li key={`${row.type}-${row.id}`} className="flex items-center gap-3 py-2.5">
                    <span
                      className={cn(
                        "flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
                        RECENT_TONE[row.type],
                      )}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <Link href={RECENT_HREF[row.type](row.id)} className="min-w-0 flex-1 hover:underline">
                      <span className="block truncate text-sm font-semibold">
                        {t(`recentType.${row.type}`, { title: row.title })}
                      </span>
                      {row.amount ? <span className="block text-xs text-muted">{formatMoney(row.amount)}</span> : null}
                    </Link>
                    <span className="shrink-0 text-xs text-muted">{ago(row.at)}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="py-8 text-center text-sm text-muted">{t("nothingYet")}</p>
          )}
        </Panel>
      </div>

      {canPos ? (
        <section className="bg-auth-panel relative mt-4 overflow-hidden rounded-2xl px-6 py-7 text-paper shadow-[var(--shadow-card)] sm:px-10">
          <div className="flex flex-col items-start gap-6 md:flex-row md:items-center">
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-paper/10 ring-1 ring-paper/15">
              <Monitor className="h-8 w-8" aria-hidden="true" />
            </span>
            <div className="flex-1">
              <h2 className="font-display text-2xl font-bold sm:text-3xl">{t("posBanner.title")}</h2>
              <p className="mt-1 text-paper/75">{t("posBanner.text")}</p>
            </div>
            <Link href="/pos">
              <Button size="lg" className="bg-brand">
                {t("posBanner.open")}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </Link>
          </div>
        </section>
      ) : null}
    </>
  );
}

export function DashboardPage() {
  const t = useTranslations("overview");
  const tc = useTranslations("common");
  const [days, setDays] = React.useState<(typeof PERIODS)[number]>(30);
  const overview = useDashboardOverview(days);
  const session = useQuery({ queryKey: ["session"], queryFn: getSession });
  const firstName = session.data?.user.fullName.split(" ")[0] ?? "";

  return (
    <div>
      <PageHeader
        title={t("dashboardTitle")}
        description={firstName ? t("welcome", { name: firstName }) : t("welcomeNoName")}
        actions={
          <div
            className="flex w-full items-center gap-1 rounded-xl border border-line bg-paper p-1 shadow-sm sm:w-auto"
            role="group"
            aria-label={t("period")}
          >
            <CalendarDays className="ml-2 hidden h-4 w-4 text-muted sm:block" aria-hidden="true" />
            {PERIODS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={days === value}
                onClick={() => setDays(value)}
                className={cn(
                  "flex-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-[13px] font-semibold transition sm:flex-none sm:px-3 sm:text-sm",
                  days === value ? "bg-brand text-paper" : "text-muted hover:text-ink",
                )}
              >
                {t("lastDays", { days: value })}
              </button>
            ))}
          </div>
        }
      />
      {overview.isLoading ? (
        <div className="mt-6 space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-5">
            {Array.from({ length: 5 }, (_, index) => (
              <Skeleton key={index} className="h-[124px] rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-80 rounded-2xl" />
        </div>
      ) : null}
      {overview.isError ? (
        <ErrorState
          className="mt-6"
          description={userFacingError(overview.error, tc("error"), tc("forbidden"))}
          onRetry={() => overview.refetch()}
        />
      ) : null}
      {overview.data ? <DashboardBody data={overview.data} days={days} /> : null}
    </div>
  );
}
