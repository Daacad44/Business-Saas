"use client";

import type { ZakatCalculationSummary, ZakatChoices } from "@daljir/types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Info, Scale } from "lucide-react";
import * as React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, Input, Label } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { PageHeader } from "@/features/accounting/components/shared";
import { formatDate, formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import {
  getZakatFigures,
  listZakat,
  markZakatPaid,
  previewZakat,
  saveZakat,
  zakatKeys,
  type ZakatFiguresResponse,
} from "../api";

/** A lunar (hijri) year is about 354 days; a solar year 365. */
const YEAR_DAYS = { LUNAR: 354, SOLAR: 365 } as const;

export function ZakatPage() {
  const t = useTranslations("zakat");
  const tc = useTranslations("common");
  const figures = useQuery({ queryKey: zakatKeys.figures, queryFn: getZakatFigures });
  const history = useQuery({ queryKey: zakatKeys.calculations, queryFn: listZakat });

  return (
    <div>
      <PageHeader title={t("title")} description={t("description")} />
      <p className="mt-4 flex max-w-3xl items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        {t("disclaimer")}
      </p>
      {figures.isError ? (
        <p className="mt-6 text-sm text-red-700">{userFacingError(figures.error, tc("error"), tc("forbidden"))}</p>
      ) : !figures.data || !history.data ? (
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-96 rounded-2xl" />
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      ) : (
        <Calculator key={history.data[0]?.id ?? "first"} figures={figures.data} history={history.data} />
      )}
    </div>
  );
}

function Calculator({ figures, history }: { figures: ZakatFiguresResponse; history: ZakatCalculationSummary[] }) {
  const t = useTranslations("zakat");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const canSave = useHasPermission("accounting.manage");
  const last = history[0];
  // Start from last time's choices, so a yearly check only needs today's gold price.
  const [choices, setChoices] = React.useState<ZakatChoices>(() => ({
    valuation: last?.choices.valuation ?? "SELLING",
    nisabBasis: last?.choices.nisabBasis ?? "GOLD",
    metalPricePerGram: last ? Number(last.choices.metalPricePerGram) : 0,
    yearBasis: last?.choices.yearBasis ?? "LUNAR",
    includeDoubtful: last?.choices.includeDoubtful ?? false,
    otherAssets: 0,
    otherLiabilities: 0,
  }));
  const [price, setPrice] = React.useState(last ? String(Number(last.choices.metalPricePerGram)) : "");
  const [notes, setNotes] = React.useState("");
  const set = (patch: Partial<ZakatChoices>) => setChoices((current) => ({ ...current, ...patch }));
  const deferred = React.useDeferredValue(choices);
  const ready = deferred.metalPricePerGram > 0;

  const preview = useQuery({
    queryKey: zakatKeys.preview(deferred),
    queryFn: () => previewZakat(deferred),
    enabled: ready,
    placeholderData: keepPreviousData,
  });
  const save = useMutation({
    mutationFn: () => saveZakat({ ...choices, notes: notes.trim() || undefined }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: zakatKeys.calculations });
      toast({ variant: "success", title: t("saved") });
    },
    onError: (error) => toast({ variant: "error", title: userFacingError(error, tc("error"), tc("forbidden")) }),
  });

  const result = ready ? preview.data?.result : undefined;
  const money = (value: string) => formatMoney(value);
  const option = (active: boolean) =>
    cn(
      "flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm transition",
      active ? "border-brand bg-brand/5" : "border-line hover:border-brand/40",
    );

  return (
    <>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="font-semibold text-ink">{t("choices")}</h2>
          <fieldset className="mt-4">
            <legend className="text-sm font-medium text-ink">{t("valuation")}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {(["SELLING", "COST"] as const).map((value) => (
                <label key={value} className={option(choices.valuation === value)}>
                  <input
                    type="radio"
                    name="valuation"
                    className="mt-1"
                    checked={choices.valuation === value}
                    onChange={() => set({ valuation: value })}
                  />
                  <span>
                    <span className="block font-medium text-ink">{t(`valuationOption.${value}`)}</span>
                    <span className="text-muted">
                      {money(value === "SELLING" ? figures.inventorySelling : figures.inventoryCost)}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="mt-4">
            <legend className="text-sm font-medium text-ink">{t("nisab")}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {(["GOLD", "SILVER"] as const).map((value) => (
                <label key={value} className={option(choices.nisabBasis === value)}>
                  <input
                    type="radio"
                    name="nisab"
                    className="mt-1"
                    checked={choices.nisabBasis === value}
                    onChange={() => set({ nisabBasis: value })}
                  />
                  <span className="font-medium text-ink">{t(`nisabOption.${value}`)}</span>
                </label>
              ))}
            </div>
            <div className="mt-3">
              <Label htmlFor="metal-price">
                {t(choices.nisabBasis === "GOLD" ? "goldPrice" : "silverPrice", { currency: figures.currency })}
              </Label>
              <Input
                id="metal-price"
                inputMode="decimal"
                placeholder={choices.nisabBasis === "GOLD" ? "95.00" : "1.10"}
                value={price}
                onChange={(event) => {
                  setPrice(event.target.value);
                  const value = Number(event.target.value);
                  set({ metalPricePerGram: Number.isFinite(value) && value > 0 ? value : 0 });
                }}
              />
              <p className="mt-1 text-xs text-muted">{t("priceHint")}</p>
            </div>
          </fieldset>
          <fieldset className="mt-4">
            <legend className="text-sm font-medium text-ink">{t("year")}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {(["LUNAR", "SOLAR"] as const).map((value) => (
                <label key={value} className={option(choices.yearBasis === value)}>
                  <input
                    type="radio"
                    name="year"
                    className="mt-1"
                    checked={choices.yearBasis === value}
                    onChange={() => set({ yearBasis: value })}
                  />
                  <span className="font-medium text-ink">{t(`yearOption.${value}`)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={choices.includeDoubtful}
              onChange={(event) => set({ includeDoubtful: event.target.checked })}
            />
            <span>
              <span className="font-medium text-ink">
                {t("includeDoubtful", { days: figures.doubtfulAfterDays, amount: money(figures.receivablesDoubtful) })}
              </span>
              <span className="block text-xs text-muted">{t("includeDoubtfulHint")}</span>
            </span>
          </label>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="other-assets">{t("otherAssets")}</Label>
              <Input
                id="other-assets"
                inputMode="decimal"
                placeholder="0.00"
                onChange={(event) => set({ otherAssets: Math.max(0, Number(event.target.value) || 0) })}
              />
            </div>
            <div>
              <Label htmlFor="other-liabilities">{t("otherLiabilities")}</Label>
              <Input
                id="other-liabilities"
                inputMode="decimal"
                placeholder="0.00"
                onChange={(event) => set({ otherLiabilities: Math.max(0, Number(event.target.value) || 0) })}
              />
            </div>
          </div>
        </Card>

        <Card className="flex flex-col">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
              <Scale className="h-6 w-6" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm text-muted">{t("due")}</p>
              <p className="font-display text-3xl font-bold text-ink">{result ? money(result.zakatDue) : "—"}</p>
              {result ? (
                <p
                  className={cn(
                    "mt-1 inline-block rounded-lg px-2 py-1 text-xs font-semibold",
                    result.reachesNisab ? "bg-emerald-50 text-emerald-700" : "bg-canvas text-ink",
                  )}
                >
                  {result.reachesNisab
                    ? t("reaches", { nisab: money(result.nisabAmount) })
                    : t("below", { nisab: money(result.nisabAmount) })}
                </p>
              ) : (
                <p className="text-sm text-muted">{t("enterPrice")}</p>
              )}
            </div>
          </div>
          <dl className="mt-5 space-y-2 text-sm">
            <Row label={t("cash")} value={money(figures.cash)} />
            <Row
              label={t("inventory")}
              value={money(choices.valuation === "SELLING" ? figures.inventorySelling : figures.inventoryCost)}
            />
            <Row label={t("receivables")} value={money(result?.receivables ?? figures.receivablesGood)} />
            {choices.otherAssets > 0 ? (
              <Row label={t("otherAssets")} value={money(choices.otherAssets.toFixed(2))} />
            ) : null}
            <Row label={t("payables")} value={`−${money(figures.payables)}`} />
            {choices.otherLiabilities > 0 ? (
              <Row label={t("otherLiabilities")} value={`−${money(choices.otherLiabilities.toFixed(2))}`} />
            ) : null}
            <div className="border-t border-line pt-2">
              <Row label={t("zakatable")} value={result ? money(result.zakatableAmount) : "—"} strong />
            </div>
            {result ? (
              <p className="text-xs text-muted">
                {t("rateLine", { rate: (Number(result.rate) * 100).toFixed(choices.yearBasis === "SOLAR" ? 3 : 1) })}
              </p>
            ) : null}
          </dl>
          <p className="mt-3 text-xs text-muted">{t("fixedAssets")}</p>
          {canSave ? (
            <div className="mt-auto pt-5">
              <Label htmlFor="zakat-notes">{t("notes")}</Label>
              <div className="mt-1 flex gap-2">
                <Input
                  id="zakat-notes"
                  value={notes}
                  placeholder={t("notesPlaceholder")}
                  onChange={(event) => setNotes(event.target.value)}
                />
                <Button disabled={!result || save.isPending} onClick={() => save.mutate()}>
                  {t("save")}
                </Button>
              </div>
            </div>
          ) : null}
        </Card>
      </div>
      <History history={history} canSave={canSave} />
    </>
  );
}

function History({ history, canSave }: { history: ZakatCalculationSummary[]; canSave: boolean }) {
  const t = useTranslations("zakat");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const pay = useMutation({
    mutationFn: (row: ZakatCalculationSummary) => markZakatPaid(row.id, { amount: Number(row.zakatDue) }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: zakatKeys.calculations });
      toast({ variant: "success", title: t("paidSaved") });
    },
    onError: (error) => toast({ variant: "error", title: userFacingError(error, tc("error"), tc("forbidden")) }),
  });
  if (!history.length) return null;
  const last = history[0]!;
  const next = new Date(new Date(last.createdAt).getTime() + YEAR_DAYS[last.choices.yearBasis] * 86_400_000);

  return (
    <Card className="mt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-ink">{t("history")}</h2>
        <p className="text-sm text-muted">{t("nextDue", { date: formatDate(next) })}</p>
      </div>
      <ul className="mt-3 divide-y divide-line">
        {history.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-medium text-ink">
                {formatDate(row.createdAt)}
                {row.notes ? ` · ${row.notes}` : ""}
              </p>
              <p className="text-xs text-muted">
                {t("historyLine", { zakatable: formatMoney(row.zakatableAmount), nisab: formatMoney(row.nisabAmount) })}
                {row.createdBy ? ` · ${row.createdBy}` : ""}
              </p>
            </div>
            <p className="font-semibold tabular-nums text-ink">{formatMoney(row.zakatDue)}</p>
            {row.paidAt ? (
              <Badge variant="success">
                <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                {t("paidOn", { date: formatDate(row.paidAt) })}
              </Badge>
            ) : Number(row.zakatDue) > 0 && canSave ? (
              <Button size="sm" variant="secondary" disabled={pay.isPending} onClick={() => pay.mutate(row)}>
                {t("markPaid")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3", strong && "font-semibold text-ink")}>
      <dt className={strong ? undefined : "text-muted"}>{label}</dt>
      <dd className="whitespace-nowrap tabular-nums">{value}</dd>
    </div>
  );
}
