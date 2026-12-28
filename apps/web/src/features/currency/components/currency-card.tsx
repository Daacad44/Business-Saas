"use client";

import type { CurrencySettings, ExchangeRateSummary } from "@daljir/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Coins } from "lucide-react";
import * as React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, Input, Label } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { currencyKeys, listRates, setCurrency, useCurrency } from "../api";
import { askFor, formatSecond } from "../lib/convert";

const CHOICES = ["SOS", "SLSH", "KES", "ETB", "DJF", "USD"] as const;

/** Settings: the second currency the tills take cash in, today's rate and the smallest note. */
export function CurrencyCard() {
  const t = useTranslations("currency");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const settings = useCurrency();
  const rates = useQuery({ queryKey: currencyKeys.rates, queryFn: listRates });

  const save = useMutation({
    mutationFn: setCurrency,
    onSuccess: async (data) => {
      queryClient.setQueryData(currencyKeys.settings, data);
      await queryClient.invalidateQueries({ queryKey: currencyKeys.rates });
      toast({ variant: "success", title: data.secondCurrency ? t("saved") : t("off") });
    },
    onError: (error) => toast({ variant: "error", title: userFacingError(error, tc("error"), tc("forbidden")) }),
  });

  if (!settings.data) return null;
  const data = settings.data;
  return (
    <CurrencyForm
      // A fresh form whenever the saved settings change, so the fields start from them.
      key={`${data.secondCurrency}:${data.rate}:${data.roundingStep}`}
      settings={data}
      rates={rates.data ?? []}
      saving={save.isPending}
      onSave={(body) => save.mutate(body)}
    />
  );
}

function CurrencyForm({
  settings,
  rates,
  saving,
  onSave,
}: {
  settings: CurrencySettings;
  rates: ExchangeRateSummary[];
  saving: boolean;
  onSave: (body: Parameters<typeof setCurrency>[0]) => void;
}) {
  const t = useTranslations("currency");
  const [code, setCode] = React.useState<string>(settings.secondCurrency ?? "");
  const [rate, setRate] = React.useState(settings.rate ?? "");
  const [step, setStep] = React.useState(settings.roundingStep ? String(Number(settings.roundingStep)) : "1000");
  const base = settings.baseCurrency;
  const choices = CHOICES.filter((choice) => choice !== base);
  const valid = code && Number(rate) > 0 && Number(step) > 0;
  const example = valid ? formatSecond(askFor("1", { currency: code, rate, step: "1" }), code) : null;

  return (
    <Card className="mt-6 max-w-xl">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
          <Coins className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="font-semibold text-ink">{t("title")}</h2>
          <p className="mt-0.5 text-sm text-muted">{t("body", { base })}</p>
        </div>
      </div>
      <form
        className="mt-4 grid gap-3 sm:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid) return;
          onSave({ secondCurrency: code, rate: Number(rate), roundingStep: Number(step) });
        }}
      >
        <div>
          <Label htmlFor="second-currency">{t("currency")}</Label>
          <select
            id="second-currency"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            className="mt-1 h-10 w-full rounded-lg border border-line bg-paper px-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
          >
            <option value="">{t("none")}</option>
            {choices.map((choice) => (
              <option key={choice} value={choice}>
                {t(`name.${choice}`)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="second-rate">{t("rate", { base })}</Label>
          <Input
            id="second-rate"
            inputMode="decimal"
            value={rate}
            disabled={!code}
            onChange={(event) => setRate(event.target.value)}
            placeholder="27000"
          />
        </div>
        <div>
          <Label htmlFor="second-step">{t("step")}</Label>
          <Input
            id="second-step"
            inputMode="numeric"
            value={step}
            disabled={!code}
            onChange={(event) => setStep(event.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
          <Button type="submit" size="sm" disabled={!valid || saving}>
            {t("save")}
          </Button>
          {settings.secondCurrency ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={saving}
              onClick={() => onSave({ secondCurrency: null })}
            >
              {t("turnOff")}
            </Button>
          ) : null}
          {example ? <span className="text-xs text-muted">{t("example", { base, amount: example })}</span> : null}
        </div>
      </form>
      {rates.length ? (
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t("history")}</p>
          <ul className="mt-2 space-y-1 text-sm">
            {rates.slice(0, 5).map((row) => (
              <li key={row.id} className="flex justify-between gap-3">
                <span className="tabular-nums text-ink">
                  1 {base} = {formatSecond(row.rate, row.currency)}
                </span>
                <span className="text-xs text-muted">
                  {formatDateTime(row.createdAt)}
                  {row.setBy ? ` · ${row.setBy}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
