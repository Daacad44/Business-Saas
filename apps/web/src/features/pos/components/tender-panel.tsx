"use client";

import { Banknote, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { changeIn, currencySign, formatSecond, toBase, type SecondCurrency } from "@/features/currency/lib/convert";
import { isMobileWallet, TENDER_METHODS } from "../api";
import { chargeHolds, type TenderDraft, type TenderPreview } from "../lib/tenders";
import { MobileCharge } from "./mobile-charge";

/** The methods most tills take, one press each; others are in the split list below. */
const QUICK_METHODS = ["CASH", "EVC_PLUS", "ZAAD", "SAHAL"] as const;

const MARKS: Record<string, { text: string; className: string }> = {
  EVC_PLUS: { text: "EVC", className: "bg-emerald-600 text-white" },
  ZAAD: { text: "ZAAD", className: "bg-sky-600 text-white" },
  SAHAL: { text: "S", className: "bg-blue-700 text-white" },
};

function MethodMark({ method, active }: { method: string; active: boolean }) {
  if (method === "CASH") return <Banknote className="h-5 w-5" aria-hidden="true" />;
  const mark = MARKS[method];
  if (!mark) return null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "rounded px-1.5 py-0.5 text-[10px] font-black tracking-tight",
        active ? "bg-paper/20 text-paper" : mark.className,
      )}
    >
      {mark.text}
    </span>
  );
}

let tenderCounter = 0;
export function newTender(method = "CASH", amount = ""): TenderDraft {
  tenderCounter += 1;
  return { id: `tender-${tenderCounter}`, method, amount, reference: "" };
}

/** How the customer pays: one or more methods, with change and any part left on account. */
export function TenderPanel({
  tenders,
  onChange,
  total,
  preview,
  disabled,
  currencies,
  mobile,
}: {
  tenders: TenderDraft[];
  onChange: (next: TenderDraft[]) => void;
  total: string;
  preview: TenderPreview;
  disabled?: boolean;
  /** Set when the business takes cash in a second currency (shillings) as well. */
  currencies?: { base: string; second: SecondCurrency } | null;
  /** Set when the business can prompt a customer's phone from this till. */
  mobile?: { sessionId: string; customerId?: string; online: boolean };
}) {
  const t = useTranslations("pos.tender");
  const tm = useTranslations("sales.method");
  const update = (id: string, patch: Partial<TenderDraft>) =>
    onChange(tenders.map((tender) => (tender.id === id ? { ...tender, ...patch } : tender)));

  const single = tenders.length === 1 ? tenders[0] : null;
  const second = currencies?.second ?? null;
  // A paid or waiting prompt keeps its tender: switching method would lose track of the money.
  const locked = tenders.some(chargeHolds);
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 block text-sm font-medium text-ink">{t("title")}</legend>
      <div className={cn("grid gap-2", second ? "grid-cols-5" : "grid-cols-4")} role="group" aria-label={t("quick")}>
        {QUICK_METHODS.map((method) => {
          const active = single?.method === method && !single.currency;
          return (
            <button
              key={method}
              type="button"
              aria-pressed={active}
              disabled={disabled || locked}
              onClick={() => onChange([newTender(method)])}
              className={cn(
                "flex h-16 flex-col items-center justify-center gap-1 rounded-xl border text-xs font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand",
                active
                  ? "border-brand bg-brand text-paper shadow-[0_6px_16px_-8px_rgb(7_87_248/0.7)]"
                  : "border-line bg-paper text-ink hover:border-brand/40",
              )}
            >
              <MethodMark method={method} active={active} />
              <span className="leading-tight">{tm(method)}</span>
            </button>
          );
        })}
        {second ? (
          <button
            type="button"
            aria-pressed={single?.method === "CASH" && single.currency === second.currency}
            disabled={disabled || locked}
            onClick={() => onChange([{ ...newTender("CASH"), currency: second.currency }])}
            className={cn(
              "flex h-16 flex-col items-center justify-center gap-1 rounded-xl border text-xs font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand",
              single?.method === "CASH" && single.currency === second.currency
                ? "border-brand bg-brand text-paper shadow-[0_6px_16px_-8px_rgb(7_87_248/0.7)]"
                : "border-line bg-paper text-ink hover:border-brand/40",
            )}
          >
            <span aria-hidden="true" className="text-sm font-black">
              {currencySign(second.currency)}
            </span>
            <span className="leading-tight">{t("cashIn", { currency: currencySign(second.currency) })}</span>
          </button>
        ) : null}
      </div>
      {tenders.map((tender, index) => {
        const held = chargeHolds(tender);
        const prompts = Boolean(mobile) && isMobileWallet(tender.method);
        return (
          <div key={tender.id} className="rounded-xl border border-line p-2">
            <div className="flex gap-2">
              <select
                aria-label={t("method", { n: index + 1 })}
                value={tender.method}
                disabled={disabled || held}
                onChange={(event) => update(tender.id, { method: event.target.value, currency: undefined })}
                className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-paper px-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
              >
                {TENDER_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {tm(method)}
                  </option>
                ))}
              </select>
              {second && tender.method === "CASH" ? (
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={t("currencyToggle", { n: index + 1 })}
                  onClick={() =>
                    update(tender.id, { currency: tender.currency ? undefined : second.currency, amount: "" })
                  }
                  className="h-10 rounded-lg border border-line bg-canvas px-2 text-xs font-bold text-ink hover:border-brand"
                >
                  {currencySign(tender.currency ?? currencies!.base)}
                </button>
              ) : null}
              <input
                aria-label={t("amount", { n: index + 1 })}
                inputMode="decimal"
                placeholder={tender.currency ? "0" : "0.00"}
                value={tender.amount}
                disabled={disabled || held}
                onChange={(event) => update(tender.id, { amount: event.target.value })}
                className="h-10 w-24 rounded-lg border border-line bg-paper px-2 text-right text-sm focus:outline-none focus:ring-2 focus:ring-brand"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled || held || tenders.length === 1}
                aria-label={t("remove")}
                onClick={() => onChange(tenders.filter((row) => row.id !== tender.id))}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
            {tender.currency && second && Number(tender.amount) > 0 ? (
              <p className="mt-1 text-right text-xs text-muted">
                ≈ {formatMoney(toBase(tender.amount, second.rate))} · 1 {currencySign(currencies!.base)} ={" "}
                {formatSecond(second.rate, second.currency)}
              </p>
            ) : null}
            {prompts && mobile ? (
              <MobileCharge
                tender={tender}
                amount={tender.amount.trim() || (single ? total : "")}
                sessionId={mobile.sessionId}
                customerId={mobile.customerId}
                online={mobile.online}
                disabled={disabled}
                onChange={(patch) => update(tender.id, patch)}
              />
            ) : tender.method !== "CASH" ? (
              <input
                aria-label={t("reference", { n: index + 1 })}
                placeholder={t("referencePlaceholder")}
                value={tender.reference}
                disabled={disabled}
                onChange={(event) => update(tender.id, { reference: event.target.value })}
                className="mt-2 h-9 w-full rounded-lg border border-line bg-paper px-2 text-xs focus:outline-none focus:ring-2 focus:ring-brand"
              />
            ) : null}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={disabled}
          onClick={() => onChange([...tenders, newTender("EVC_PLUS")])}
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> {t("split")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={disabled || locked}
          onClick={() => onChange([newTender("CASH", total)])}
        >
          {t("exactCash")}
        </Button>
      </div>
      <dl className="space-y-1 rounded-xl bg-canvas/70 p-3 text-sm">
        <div className="flex justify-between">
          <dt>{t("tendered")}</dt>
          <dd>{formatMoney(preview.tendered)}</dd>
        </div>
        {Number(preview.change) > 0 ? (
          <div className="flex justify-between font-semibold text-ink">
            <dt>{t("change")}</dt>
            <dd className="text-right">
              {formatMoney(preview.change)}
              {second ? (
                <span className="block text-xs font-medium text-muted">
                  {t("orChange", { amount: formatSecond(changeIn(preview.change, second), second.currency) })}
                </span>
              ) : null}
            </dd>
          </div>
        ) : null}
        {Number(preview.remainder) > 0 ? (
          <div className="flex justify-between font-semibold text-accent">
            <dt>{t("remainder")}</dt>
            <dd>{formatMoney(preview.remainder)}</dd>
          </div>
        ) : null}
      </dl>
      {preview.nonCashOver ? (
        <p role="alert" className="text-xs text-red-700">
          {t("nonCashOver")}
        </p>
      ) : null}
    </fieldset>
  );
}
