"use client";

import type { JournalSource, JournalStatus, LedgerAccountType } from "@daljir/types";
import { useTranslations } from "next-intl";
import type * as React from "react";
import { Badge } from "@/components/ui/badge";
import { TextField } from "@/components/ui/form-field";
import { formatMoney } from "@/lib/format";

/** A calendar day as the browser sees it, YYYY-MM-DD. */
export function isoDay(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function monthToDate() {
  const now = new Date();
  return { from: isoDay(new Date(now.getFullYear(), now.getMonth(), 1)), to: isoDay(now) };
}

export const ACCOUNT_TYPES: readonly LedgerAccountType[] = ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"];

export const JOURNAL_SOURCES: readonly JournalSource[] = [
  "MANUAL",
  "SALE",
  "SALE_RETURN",
  "CUSTOMER_PAYMENT",
  "CUSTOMER_REFUND",
  "PURCHASE",
  "PURCHASE_RETURN",
  "SUPPLIER_PAYMENT",
  "SUPPLIER_INVOICE",
  "EXPENSE",
  "STOCK_MOVEMENT",
  "CASH_DRAWER",
  "REVERSAL",
];

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-4xl">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap items-end gap-3">{children}</div> : null}
    </div>
  );
}

export function StatusBadge({ status }: { status: JournalStatus }) {
  const t = useTranslations("accounting");
  return <Badge variant={status === "POSTED" ? "success" : "warning"}>{t(`journalStatus.${status}`)}</Badge>;
}

export function SourceLabel({ source }: { source: JournalSource }) {
  const t = useTranslations("accounting");
  return <span className="text-sm">{t(`source.${source}`)}</span>;
}

/** An amount, or a dash for zero, so ledgers read like ledgers. */
export function Amount({ value }: { value: string }) {
  return <span className="tabular-nums">{Number(value) === 0 ? "—" : formatMoney(value)}</span>;
}

export function RangeFields({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (range: { from: string; to: string }) => void;
}) {
  const t = useTranslations("accounting");
  return (
    <>
      <TextField
        label={t("from")}
        type="date"
        value={from}
        max={to || undefined}
        onChange={(event) => onChange({ from: event.target.value, to })}
      />
      <TextField
        label={t("to")}
        type="date"
        value={to}
        min={from || undefined}
        onChange={(event) => onChange({ from, to: event.target.value })}
      />
    </>
  );
}
