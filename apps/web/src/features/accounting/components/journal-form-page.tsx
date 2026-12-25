"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { TextareaField, TextField } from "@/components/ui/form-field";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { cn } from "@/lib/utils";
import { useAccounts, useCreateJournal, useJournal, useUpdateJournal } from "../hooks";
import { isoDay, PageHeader } from "./shared";

type Line = { key: number; accountId: string; debit: string; credit: string; description: string };

let nextKey = 1;
const blankLine = (): Line => ({ key: nextKey++, accountId: "", debit: "", credit: "", description: "" });
const cents = (value: string) => Math.round((Number(value) || 0) * 100);

export function JournalFormPage({ entryId }: { entryId?: string }) {
  const existing = useJournal(entryId ?? "");
  if (entryId && existing.isLoading) return <Skeleton className="h-64 w-full" />;
  const entry = existing.data;
  return (
    <JournalForm
      key={entry?.id ?? "new"}
      entryId={entryId}
      initial={
        entry
          ? {
              entryDate: entry.entryDate.slice(0, 10),
              memo: entry.memo ?? "",
              lines: entry.lines.map((line) => ({
                key: nextKey++,
                accountId: line.accountId,
                debit: Number(line.debit) ? line.debit : "",
                credit: Number(line.credit) ? line.credit : "",
                description: line.description ?? "",
              })),
            }
          : undefined
      }
    />
  );
}

function JournalForm({
  entryId,
  initial,
}: {
  entryId?: string;
  initial?: { entryDate: string; memo: string; lines: Line[] };
}) {
  const t = useTranslations("accounting");
  const tc = useTranslations("common");
  const router = useRouter();
  const { toast } = useToast();
  const accounts = useAccounts();
  const create = useCreateJournal();
  const update = useUpdateJournal();
  const [entryDate, setEntryDate] = React.useState(initial?.entryDate ?? isoDay(new Date()));
  const [memo, setMemo] = React.useState(initial?.memo ?? "");
  const [lines, setLines] = React.useState<Line[]>(initial?.lines ?? [blankLine(), blankLine()]);
  const [error, setError] = React.useState<string>();
  const pending = create.isPending || update.isPending;

  const active = (accounts.data ?? []).filter((account) => account.status === "ACTIVE");
  const debit = lines.reduce((sum, line) => sum + cents(line.debit), 0);
  const credit = lines.reduce((sum, line) => sum + cents(line.credit), 0);
  const balanced = debit > 0 && debit === credit;

  function change(key: number, patch: Partial<Line>) {
    setLines((current) =>
      current.map((line) => {
        if (line.key !== key) return line;
        const next = { ...line, ...patch };
        // A line is a debit or a credit, never both.
        if (patch.debit) next.credit = "";
        if (patch.credit) next.debit = "";
        return next;
      }),
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const used = lines.filter((line) => line.accountId && (cents(line.debit) || cents(line.credit)));
    if (used.length < 2) return setError(t("needTwoLines"));
    if (!balanced) return setError(t("mustBalance"));
    const body = {
      entryDate,
      memo: memo.trim() || undefined,
      lines: used.map((line) => ({
        accountId: line.accountId,
        debit: cents(line.debit) / 100,
        credit: cents(line.credit) / 100,
        description: line.description.trim() || undefined,
      })),
    };
    try {
      const saved = entryId ? await update.mutateAsync({ id: entryId, ...body }) : await create.mutateAsync(body);
      toast({ title: t("draftSaved"), variant: "success" });
      router.push(`/accounting/journals/${saved.id}`);
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <div>
      <Link href="/accounting/journals" className="text-sm text-muted hover:text-ink">
        ← {t("journalsTitle")}
      </Link>
      <PageHeader title={entryId ? t("editJournal") : t("newJournal")} description={t("journalFormDescription")} />
      <form className="mt-6 space-y-6" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
          <TextField
            label={t("date")}
            type="date"
            required
            value={entryDate}
            onChange={(event) => setEntryDate(event.target.value)}
          />
          <TextareaField label={t("memo")} value={memo} rows={1} onChange={(event) => setMemo(event.target.value)} />
        </div>

        <div className="overflow-x-auto rounded-2xl border border-line bg-paper">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("lines")}</caption>
            <thead className="text-left text-muted">
              <tr>
                <th className="p-3 font-medium">{t("account")}</th>
                <th className="p-3 font-medium">{t("lineDescription")}</th>
                <th className="w-36 p-3 text-right font-medium">{t("debit")}</th>
                <th className="w-36 p-3 text-right font-medium">{t("credit")}</th>
                <th className="w-12 p-3">
                  <span className="sr-only">{tc("delete")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => (
                <tr key={line.key} className="border-t border-line">
                  <td className="p-2">
                    <select
                      aria-label={`${t("account")} ${index + 1}`}
                      value={line.accountId}
                      onChange={(event) => change(line.key, { accountId: event.target.value })}
                      className="h-10 w-full rounded-xl border border-line bg-paper px-3"
                    >
                      <option value="">{t("chooseAccount")}</option>
                      {active.map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.code} {account.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="p-2">
                    <input
                      aria-label={`${t("lineDescription")} ${index + 1}`}
                      value={line.description}
                      onChange={(event) => change(line.key, { description: event.target.value })}
                      className="h-10 w-full rounded-xl border border-line bg-paper px-3"
                    />
                  </td>
                  <td className="p-2">
                    <input
                      aria-label={`${t("debit")} ${index + 1}`}
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={line.debit}
                      onChange={(event) => change(line.key, { debit: event.target.value })}
                      className="h-10 w-full rounded-xl border border-line bg-paper px-3 text-right tabular-nums"
                    />
                  </td>
                  <td className="p-2">
                    <input
                      aria-label={`${t("credit")} ${index + 1}`}
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={line.credit}
                      onChange={(event) => change(line.key, { credit: event.target.value })}
                      className="h-10 w-full rounded-xl border border-line bg-paper px-3 text-right tabular-nums"
                    />
                  </td>
                  <td className="p-2 text-center">
                    <button
                      type="button"
                      aria-label={`${tc("delete")} ${index + 1}`}
                      disabled={lines.length <= 2}
                      onClick={() => setLines((current) => current.filter((row) => row.key !== line.key))}
                      className="text-muted hover:text-ink disabled:opacity-30"
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-line font-semibold">
                <td className="p-3" colSpan={2}>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setLines((c) => [...c, blankLine()])}>
                    + {t("addLine")}
                  </Button>
                </td>
                <td className="p-3 text-right tabular-nums">{formatMoney(debit / 100)}</td>
                <td className="p-3 text-right tabular-nums">{formatMoney(credit / 100)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>

        <p role="status" className={cn("text-sm", balanced ? "text-emerald-700" : "text-amber-700")}>
          {balanced ? t("balancedNote") : t("difference", { amount: formatMoney(Math.abs(debit - credit) / 100) })}
        </p>
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <div className="flex gap-3">
          <Button type="submit" disabled={pending || !balanced}>
            {t("saveDraft")}
          </Button>
          <Button type="button" variant="secondary" onClick={() => router.back()} disabled={pending}>
            {tc("cancel")}
          </Button>
        </div>
      </form>
    </div>
  );
}
