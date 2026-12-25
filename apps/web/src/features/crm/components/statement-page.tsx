"use client";

import { ArrowLeft, Printer } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { DateField } from "@/components/ui/form-field";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate, formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import type { StatementParty } from "../api";
import { useStatement } from "../hooks";

function isoDay(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** A printable account statement for a customer or a supplier. */
export function StatementPage({ party, id }: { party: StatementParty; id: string }) {
  const t = useTranslations("statements");
  const tc = useTranslations("common");
  const today = new Date();
  const [from, setFrom] = React.useState(isoDay(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [to, setTo] = React.useState(isoDay(today));
  const statement = useStatement(party, id, { from: from || undefined, to: to || undefined });
  const back = party === "customers" ? `/customers/${id}` : `/suppliers/${id}`;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <Link href={back} className="inline-flex items-center gap-2 text-sm font-semibold text-brand">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("back")}
          </Link>
          <h1 className="mt-2 font-display text-4xl">{t(party === "customers" ? "customerTitle" : "supplierTitle")}</h1>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <DateField
            label={t("from")}
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            wrapperClassName="w-44"
          />
          <DateField
            label={t("to")}
            value={to}
            onChange={(event) => setTo(event.target.value)}
            wrapperClassName="w-44"
          />
          <Button variant="secondary" onClick={() => window.print()} disabled={!statement.data}>
            <Printer className="h-4 w-4" aria-hidden="true" /> {t("print")}
          </Button>
        </div>
      </div>

      {statement.isLoading ? (
        <Skeleton className="mt-6 h-96 w-full" />
      ) : statement.isError || !statement.data ? (
        <ErrorState
          description={userFacingError(statement.error, tc("error"), tc("forbidden"))}
          onRetry={() => statement.refetch()}
        />
      ) : (
        <article className="account-statement mt-6 rounded-3xl border border-line bg-paper p-6 print:border-0 print:p-0">
          <header className="flex flex-wrap justify-between gap-4">
            <div>
              <p className="font-display text-2xl">{statement.data.business.name}</p>
              <p className="text-sm text-muted">
                {t("period", {
                  from: formatDate(`${statement.data.from}T12:00:00`),
                  to: formatDate(`${statement.data.to}T12:00:00`),
                })}
              </p>
            </div>
            <div className="text-right text-sm">
              <p className="font-semibold">{statement.data.party.name}</p>
              {statement.data.party.phone ? <p>{statement.data.party.phone}</p> : null}
              {statement.data.party.address ? <p className="text-muted">{statement.data.party.address}</p> : null}
            </div>
          </header>

          <table className="mt-6 w-full border-collapse text-sm">
            <caption className="sr-only">{t("lines")}</caption>
            <thead>
              <tr className="border-b border-line text-left text-xs font-semibold uppercase tracking-wide text-muted">
                <th scope="col" className="py-2 pr-3">
                  {t("date")}
                </th>
                <th scope="col" className="py-2 pr-3">
                  {t("entry")}
                </th>
                <th scope="col" className="py-2 pr-3">
                  {t("reference")}
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  {t(party === "customers" ? "charged" : "billed")}
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  {t(party === "customers" ? "received" : "paid")}
                </th>
                <th scope="col" className="py-2 text-right">
                  {t("balance")}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-line">
                <td className="py-2 pr-3" colSpan={5}>
                  {t("opening")}
                </td>
                <td className="py-2 text-right font-semibold">{formatMoney(statement.data.openingBalance)}</td>
              </tr>
              {statement.data.lines.length === 0 ? (
                <tr>
                  <td className="py-6 text-center text-muted" colSpan={6}>
                    {t("noActivity")}
                  </td>
                </tr>
              ) : (
                statement.data.lines.map((line, index) => (
                  <tr key={index} className="border-b border-line last:border-0">
                    <td className="py-2 pr-3">{formatDate(line.date)}</td>
                    <td className="py-2 pr-3">{t(`types.${line.type}`)}</td>
                    <td className="py-2 pr-3">
                      {line.reference}
                      {line.description ? <span className="text-muted"> · {line.description}</span> : null}
                    </td>
                    <td className="py-2 pr-3 text-right">{Number(line.debit) ? formatMoney(line.debit) : ""}</td>
                    <td className="py-2 pr-3 text-right">{Number(line.credit) ? formatMoney(line.credit) : ""}</td>
                    <td className="py-2 text-right">{formatMoney(line.balance)}</td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-ink font-semibold">
                <td className="py-2 pr-3" colSpan={3}>
                  {t("closing")}
                </td>
                <td className="py-2 pr-3 text-right">{formatMoney(statement.data.totalDebit)}</td>
                <td className="py-2 pr-3 text-right">{formatMoney(statement.data.totalCredit)}</td>
                <td className="py-2 text-right">{formatMoney(statement.data.closingBalance)}</td>
              </tr>
            </tfoot>
          </table>
          <p className="mt-4 text-xs text-muted">{t(party === "customers" ? "customerNote" : "supplierNote")}</p>
        </article>
      )}
    </div>
  );
}
