"use client";

import type { MembershipSummary, PermissionKey } from "@daljir/types";
import {
  BarChart3,
  FileText,
  Home,
  LayoutGrid,
  type LucideIcon,
  PackagePlus,
  Plus,
  Receipt,
  ShoppingBag,
  ShoppingCart,
  Upload,
  UserPlus,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { cn } from "@/lib/utils";

type Tab = {
  href: string;
  key: string;
  icon: LucideIcon;
  permission?: PermissionKey;
  match: (path: string) => boolean;
};

const TABS: Tab[] = [
  { href: "/dashboard", key: "home", icon: Home, permission: "reports.read", match: (p) => p === "/dashboard" },
  { href: "/pos", key: "pos", icon: ShoppingCart, permission: "sales.create", match: (p) => p.startsWith("/pos") },
  {
    href: "/reports/sales",
    key: "reports",
    icon: BarChart3,
    permission: "reports.read",
    match: (p) => p.startsWith("/reports") || p.startsWith("/intelligence"),
  },
  { href: "/menu", key: "menu", icon: LayoutGrid, match: (p) => p === "/menu" },
];

type Action = { href: string; key: string; icon: LucideIcon; permission: PermissionKey };

/** What "+" offers, each only to members who may do it. */
export const CREATE_ACTIONS: Action[] = [
  { href: "/pos", key: "newSale", icon: ShoppingCart, permission: "sales.create" },
  { href: "/inventory/products?new=1", key: "newProduct", icon: PackagePlus, permission: "inventory.create" },
  { href: "/customers?new=1", key: "newCustomer", icon: UserPlus, permission: "customers.create" },
  { href: "/sales-orders/new", key: "newOrder", icon: FileText, permission: "sales.create" },
  { href: "/purchases/new", key: "newPurchase", icon: ShoppingBag, permission: "purchases.create" },
  { href: "/expenses/new", key: "newExpense", icon: Receipt, permission: "expenses.create" },
  { href: "/imports", key: "importData", icon: Upload, permission: "settings.manage" },
];

function CreateSheet({ actions, onClose }: { actions: Action[]; onClose: () => void }) {
  const t = useTranslations("mobile");
  const closeRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[60] lg:hidden" role="dialog" aria-modal="true" aria-label={t("create")}>
      <div className="absolute inset-0 bg-navy/60 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div className="animate-sheet-up absolute inset-x-0 bottom-0 rounded-t-3xl bg-paper px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-3 shadow-[var(--shadow-pop)]">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line" aria-hidden="true" />
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-ink">{t("create")}</h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="grid h-9 w-9 place-items-center rounded-full bg-canvas text-ink"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <ul className="grid grid-cols-3 gap-2.5">
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <li key={action.key}>
                <Link
                  href={action.href}
                  onClick={onClose}
                  className="flex h-full flex-col items-center gap-2 rounded-2xl border border-line bg-paper px-2 py-3.5 text-center text-[13px] font-semibold leading-tight text-ink transition active:scale-[0.97] active:bg-canvas"
                >
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand/10 text-brand">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  {t(`action.${action.key}`)}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** Phone and tablet navigation: four tabs and a raised "+" in the middle. Hidden on desktop. */
export function BottomNav({ membership }: { membership: MembershipSummary }) {
  const t = useTranslations("mobile");
  const pathname = usePathname() ?? "";
  const [creating, setCreating] = React.useState(false);
  const allowed = (permission?: PermissionKey) => !permission || membership.permissions.includes(permission);
  const tabs = TABS.filter((tab) => allowed(tab.permission));
  const actions = CREATE_ACTIONS.filter((action) => allowed(action.permission));
  const half = Math.ceil(tabs.length / 2);
  const close = React.useCallback(() => setCreating(false), []);

  const renderTab = (tab: Tab) => {
    const active = tab.match(pathname);
    const Icon = tab.icon;
    return (
      <Link
        key={tab.key}
        href={tab.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl py-1.5 text-[11px] font-semibold transition",
          active ? "bg-brand/10 text-brand" : "text-muted active:text-ink",
        )}
      >
        <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.4 : 2} aria-hidden="true" />
        {t(`tab.${tab.key}`)}
      </Link>
    );
  };

  return (
    <>
      <nav
        aria-label={t("tabs")}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line/80 bg-paper/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-16px_rgb(11_22_60/0.35)] backdrop-blur lg:hidden"
      >
        <div className="mx-auto flex h-16 max-w-xl items-stretch gap-1 px-2 py-1.5">
          {tabs.slice(0, half).map(renderTab)}
          {actions.length ? (
            <div className="flex flex-1 justify-center">
              <button
                type="button"
                onClick={() => setCreating(true)}
                aria-label={t("create")}
                aria-haspopup="dialog"
                className="-mt-7 grid h-14 w-14 place-items-center rounded-full bg-brand text-paper shadow-[0_10px_24px_-8px_rgb(7_87_248/0.85)] ring-4 ring-paper transition active:scale-95"
              >
                <Plus className="h-7 w-7" strokeWidth={2.5} aria-hidden="true" />
              </button>
            </div>
          ) : null}
          {tabs.slice(half).map(renderTab)}
        </div>
      </nav>
      {creating ? <CreateSheet actions={actions} onClose={close} /> : null}
    </>
  );
}
