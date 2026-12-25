"use client";

import type { StatementSection } from "@daljir/types";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { ErrorState } from "@/components/ui/error-state";
import { TextField } from "@/components/ui/form-field";
import { Skeleton } from "@/components/ui/skeleton";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { cn } from "@/lib/utils";
import { useBalanceSheet, useCashFlow, useProfitAndLoss, useTrialBalance } from "../hooks";
import { ModuleKpis } from "@/features/overview/components/kpi-cards";
import { isoDay, monthToDate, PageHeader, RangeFields } from "./shared";

type Tab = "trial-balance" | "profit-and-loss" | "balance-sheet" | "cash-flow";
const TABS: readonly Tab[] = ["trial-balance", "profit-and-loss", "balance-sheet", "cash-flow"];

function Row({ label, value, strong, href }: { label: string; value: string; strong?: boolean; href?: string }) {
  return (
    <div className={cn("flex justify-between gap-4 border-t border-line px-4 py-2", strong && "font-semibold")}>
      {href ? (
        <Link href={href} className="hover:underline">
          {label}
        </Link>
      ) : (
        <span>{label}</span>
      )}
      <span className="tabular-nums">{formatMoney(value)}</span>
    </div>
  );
}

function Section({ title, section, totalLabel }: { title: string; section: StatementSection; totalLabel: string }) {
  const t = useTranslations("accounting");
  return (
    <section className="rounded-2xl border border-line bg-paper py-2">
      <h3 className="px-4 py-2 font-display text-lg">{title}</h3>
      {section.rows.length === 0 ? <p className="px-4 pb-2 text-sm text-muted">{t("nothingYet")}</p> : null}
      {section.rows.map((row) => (
        <Row
          key={row.accountId}
          label={`${row.code} ${row.name}`}
          value={row.amount}
          href={`/accounting/accounts/${row.accountId}`}
        />
      ))}
      <Row label={totalLabel} value={section.total} strong />
    </section>
  );
}

function Loading({
  query,
}: {
  query: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
}) {
  const tc = useTranslations("common");
  if (query.isLoading) return <Skeleton className="h-64 w-full" />;
  if (query.isError)
    return (
      <ErrorState title={userFacingError(query.error, tc("error"), tc("forbidden"))} onRetry={() => query.refetch()} />
    );
  return null;
}

function BalancedBadge({ balanced }: { balanced: boolean }) {
  const t = useTranslations("accounting");
  return <Badge variant={balanced ? "success" : "danger"}>{balanced ? t("balanced") : t("notBalanced")}</Badge>;
}

function TrialBalancePanel({ asOf }: { asOf: string }) {
  const t = useTranslations("accounting");
  const query = useTrialBalance(asOf);
  if (!query.data) return <Loading query={query} />;
  const data = query.data;
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-paper">
      <table className="w-full text-sm">
        <caption className="p-4 text-left">
          <BalancedBadge balanced={data.balanced} />
        </caption>
        <thead className="text-left text-muted">
          <tr>
            <th className="p-3 font-medium">{t("account")}</th>
            <th className="p-3 font-medium">{t("type")}</th>
            <th className="p-3 text-right font-medium">{t("debit")}</th>
            <th className="p-3 text-right font-medium">{t("credit")}</th>
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row) => (
            <tr key={row.accountId} className="border-t border-line">
              <td className="p-3">
                <Link className="hover:underline" href={`/accounting/accounts/${row.accountId}`}>
                  {row.code} {row.name}
                </Link>
              </td>
              <td className="p-3">{t(`accountType.${row.type}`)}</td>
              <td className="p-3 text-right tabular-nums">{Number(row.debit) ? formatMoney(row.debit) : ""}</td>
              <td className="p-3 text-right tabular-nums">{Number(row.credit) ? formatMoney(row.credit) : ""}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-line font-semibold">
            <td className="p-3" colSpan={2}>
              {t("total")}
            </td>
            <td className="p-3 text-right tabular-nums">{formatMoney(data.totalDebit)}</td>
            <td className="p-3 text-right tabular-nums">{formatMoney(data.totalCredit)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function ProfitAndLossPanel({ range }: { range: { from: string; to: string } }) {
  const t = useTranslations("accounting");
  const query = useProfitAndLoss(range);
  if (!query.data) return <Loading query={query} />;
  const data = query.data;
  return (
    <div className="space-y-4">
      <Section title={t("income")} section={data.income} totalLabel={t("totalIncome")} />
      <Section title={t("costOfSales")} section={data.costOfSales} totalLabel={t("totalCostOfSales")} />
      <div className="rounded-2xl border border-line bg-paper py-1">
        <Row label={t("grossProfit")} value={data.grossProfit} strong />
      </div>
      <Section title={t("expensesHeading")} section={data.expenses} totalLabel={t("totalExpenses")} />
      <div className="rounded-2xl border border-navy bg-paper py-1">
        <Row label={t("netProfit")} value={data.netProfit} strong />
      </div>
    </div>
  );
}

function BalanceSheetPanel({ asOf }: { asOf: string }) {
  const t = useTranslations("accounting");
  const query = useBalanceSheet(asOf);
  if (!query.data) return <Loading query={query} />;
  const data = query.data;
  return (
    <div className="space-y-4">
      <BalancedBadge balanced={data.balanced} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title={t("assets")} section={data.assets} totalLabel={t("totalAssets")} />
        <div className="space-y-4">
          <Section title={t("liabilities")} section={data.liabilities} totalLabel={t("totalLiabilities")} />
          <Section title={t("equity")} section={data.equity} totalLabel={t("totalEquity")} />
          <div className="rounded-2xl border border-line bg-paper py-1">
            <Row label={t("currentEarnings")} value={data.currentEarnings} />
            <Row label={t("totalLiabilitiesAndEquity")} value={data.totalLiabilitiesAndEquity} strong />
          </div>
        </div>
      </div>
    </div>
  );
}

function CashFlowPanel({ range }: { range: { from: string; to: string } }) {
  const t = useTranslations("accounting");
  const query = useCashFlow(range);
  if (!query.data) return <Loading query={query} />;
  const data = query.data;
  return (
    <div className="space-y-4 rounded-2xl border border-line bg-paper py-2">
      <Row label={t("openingCash")} value={data.openingCash} strong />
      <h3 className="px-4 pt-3 font-display text-lg">{t("inflows")}</h3>
      {data.inflows.map((row) => (
        <Row key={`in-${row.key}`} label={t(`source.${row.key}`)} value={row.amount} />
      ))}
      <h3 className="px-4 pt-3 font-display text-lg">{t("outflows")}</h3>
      {data.outflows.map((row) => (
        <Row key={`out-${row.key}`} label={t(`source.${row.key}`)} value={row.amount} />
      ))}
      <Row label={t("netChange")} value={data.netChange} strong />
      <Row label={t("closingCash")} value={data.closingCash} strong />
    </div>
  );
}

export function FinancialReportsPage({ initialTab }: { initialTab?: string }) {
  const t = useTranslations("accounting");
  const [tab, setTab] = React.useState<Tab>(TABS.includes(initialTab as Tab) ? (initialTab as Tab) : "trial-balance");
  const [range, setRange] = React.useState(monthToDate);
  const [asOf, setAsOf] = React.useState(() => isoDay(new Date()));
  const pointInTime = tab === "trial-balance" || tab === "balance-sheet";

  return (
    <div>
      <PageHeader title={t("reportsTitle")} description={t("reportsDescription")}>
        {pointInTime ? (
          <TextField label={t("asOf")} type="date" value={asOf} onChange={(event) => setAsOf(event.target.value)} />
        ) : (
          <RangeFields from={range.from} to={range.to} onChange={setRange} />
        )}
      </PageHeader>
      <ModuleKpis module="finance" className="mt-6" />
      <Tabs
        className="mt-6"
        label={t("reportsTitle")}
        value={tab}
        onValueChange={(value) => setTab(value as Tab)}
        items={TABS.map((value) => ({ value, label: t(`report.${value}`) }))}
      />
      <div className="mt-6">
        <TabPanel value="trial-balance" activeValue={tab}>
          {tab === "trial-balance" ? <TrialBalancePanel asOf={asOf} /> : null}
        </TabPanel>
        <TabPanel value="profit-and-loss" activeValue={tab}>
          {tab === "profit-and-loss" ? <ProfitAndLossPanel range={range} /> : null}
        </TabPanel>
        <TabPanel value="balance-sheet" activeValue={tab}>
          {tab === "balance-sheet" ? <BalanceSheetPanel asOf={asOf} /> : null}
        </TabPanel>
        <TabPanel value="cash-flow" activeValue={tab}>
          {tab === "cash-flow" ? <CashFlowPanel range={range} /> : null}
        </TabPanel>
      </div>
    </div>
  );
}
