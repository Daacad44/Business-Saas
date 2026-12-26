"use client";

import type { PosCatalogItem } from "@daljir/types";
import { Banknote, Clock, Percent, ScanBarcode, User } from "lucide-react";
import { useTranslations } from "next-intl";
import { formatMoney, formatQuantity } from "@/lib/format";
import { cn } from "@/lib/utils";

function stockTone(available: string | null) {
  if (available === null) return null;
  const value = Number(available);
  if (value <= 0) return "bg-red-50 text-red-700";
  if (value <= 10) return "bg-amber-50 text-amber-700";
  return "bg-emerald-50 text-emerald-700";
}

/** One product on the till's grid: a press adds one to the cart. */
export function ProductTile({
  item,
  onAdd,
  disabled,
}: {
  item: PosCatalogItem;
  onAdd: () => void;
  disabled?: boolean;
}) {
  const t = useTranslations("pos.grid");
  const tone = stockTone(item.available);
  return (
    <button
      type="button"
      onClick={onAdd}
      disabled={disabled}
      aria-label={t("add", { name: item.name, price: formatMoney(item.unitPrice) })}
      className="group flex h-full w-full flex-col items-center rounded-2xl border border-line/80 bg-paper p-3 text-center shadow-[var(--shadow-card)] transition hover:-translate-y-0.5 hover:border-brand/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
    >
      <span className="flex h-24 w-full items-center justify-center overflow-hidden rounded-xl bg-canvas">
        {item.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- product photos live on arbitrary https hosts
          <img src={item.imageUrl} alt="" className="h-full w-full object-contain" />
        ) : (
          <span aria-hidden="true" className="font-display text-3xl font-bold text-brand/40">
            {item.name.slice(0, 1).toUpperCase()}
          </span>
        )}
      </span>
      <span className="mt-2 line-clamp-2 min-h-[2.5rem] text-sm font-semibold leading-tight text-ink">{item.name}</span>
      <span className="mt-1 font-display text-base font-bold text-ink">{formatMoney(item.unitPrice)}</span>
      {tone && item.available !== null ? (
        <span className={cn("mt-1.5 rounded-md px-2 py-0.5 text-xs font-semibold", tone)}>
          {t("stock", { quantity: formatQuantity(item.available, { maximumFractionDigits: 3 }) })}
        </span>
      ) : null}
    </button>
  );
}

export function CartThumb({ url, name }: { url: string | null; name: string }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element -- product photos live on arbitrary https hosts
    <img src={url} alt="" className="h-10 w-10 shrink-0 rounded-lg border border-line object-cover" />
  ) : (
    <span
      aria-hidden="true"
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-canvas text-sm font-bold text-brand"
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** The till's keyboard shortcuts, also usable with a pointer. */
export function ShortcutBar({
  onScan,
  onCustomer,
  onDiscount,
  onHistory,
  onPay,
}: {
  onScan: () => void;
  onCustomer: () => void;
  onDiscount: () => void;
  onHistory: () => void;
  onPay: () => void;
}) {
  const t = useTranslations("pos.bar");
  const items = [
    { key: "scan", icon: ScanBarcode, shortcut: "F2", run: onScan },
    { key: "customer", icon: User, shortcut: "F3", run: onCustomer },
    { key: "discount", icon: Percent, shortcut: "F4", run: onDiscount },
    { key: "history", icon: Clock, shortcut: "F7", run: onHistory },
    { key: "pay", icon: Banknote, shortcut: "F12", run: onPay },
  ] as const;
  return (
    <nav
      aria-label={t("label")}
      className="mt-5 grid grid-cols-2 gap-2 rounded-2xl border border-line/80 bg-paper p-2 shadow-[var(--shadow-card)] sm:grid-cols-5"
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={item.run}
          aria-keyshortcuts={item.shortcut}
          className="flex h-12 items-center gap-3 rounded-xl px-3 text-sm font-semibold text-ink transition hover:bg-canvas focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <item.icon className="h-5 w-5 text-ink/70" aria-hidden="true" />
          <span className="flex-1 text-left">{t(item.key)}</span>
          <kbd className="rounded-md border border-line bg-canvas px-1.5 py-0.5 text-[11px] text-muted">
            {item.shortcut}
          </kbd>
        </button>
      ))}
    </nav>
  );
}
