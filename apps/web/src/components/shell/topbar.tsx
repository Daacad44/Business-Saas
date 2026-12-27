"use client";

import type { MembershipSummary } from "@daljir/types";
import { Bell, ChevronDown, CircleHelp, Menu, Search } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import * as React from "react";
import { setLocale } from "@/app/actions/locale";
import { BrandLogo } from "@/components/brand-logo";
import { Avatar } from "@/components/ui/avatar";
import { useAlerts } from "@/features/overview/hooks";
import { cn } from "@/lib/utils";
import { CommandPalette } from "./command-palette";
import { useLogout } from "./user-card";
import { useDismiss } from "./use-dismiss";

// On phones the bar is navy, so its icons are white there.
const iconButton =
  "relative inline-flex h-10 w-10 items-center justify-center rounded-xl text-ink/80 transition hover:bg-canvas hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand max-lg:text-paper max-lg:hover:bg-paper/10 max-lg:hover:text-paper";

function Flag({ locale }: { locale: string }) {
  // Somalia: a white star on light blue. English: a neutral globe-blue tile.
  return locale === "so" ? (
    <svg viewBox="0 0 30 20" className="h-4 w-6 rounded-[3px]" aria-hidden="true">
      <rect width="30" height="20" fill="#4189dd" />
      <polygon
        fill="#fff"
        points="15,4.5 16.18,8.13 20,8.13 16.91,10.37 18.09,14 15,11.76 11.91,14 13.09,10.37 10,8.13 13.82,8.13"
      />
    </svg>
  ) : (
    <svg viewBox="0 0 30 20" className="h-4 w-6 rounded-[3px]" aria-hidden="true">
      <rect width="30" height="20" fill="#012169" />
      <path d="M0 0 30 20M30 0 0 20" stroke="#fff" strokeWidth="4" />
      <path d="M0 0 30 20M30 0 0 20" stroke="#c8102e" strokeWidth="1.5" />
      <path d="M15 0v20M0 10h30" stroke="#fff" strokeWidth="6" />
      <path d="M15 0v20M0 10h30" stroke="#c8102e" strokeWidth="3.5" />
    </svg>
  );
}

function LanguageMenu() {
  const locale = useLocale();
  const t = useTranslations("shell");
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  async function change(next: "en" | "so") {
    setOpen(false);
    await setLocale(next);
    router.refresh();
  }
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("language")}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-10 items-center gap-2 rounded-xl px-2.5 text-sm font-semibold text-ink transition hover:bg-canvas focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <Flag locale={locale} />
        {locale.toUpperCase()}
        <ChevronDown className="h-4 w-4 text-muted" aria-hidden="true" />
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-44 rounded-xl border border-line bg-paper p-1.5 shadow-[var(--shadow-pop)]"
        >
          {(["so", "en"] as const).map((value) => (
            <button
              key={value}
              role="menuitemradio"
              aria-checked={locale === value}
              type="button"
              onClick={() => change(value)}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-canvas",
                locale === value && "font-semibold text-brand",
              )}
            >
              <Flag locale={value} />
              {t(`languages.${value}`)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function AlertsBell() {
  const t = useTranslations("shell");
  const alerts = useAlerts(true);
  const [open, setOpen] = React.useState(false);
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const total = alerts.data?.total ?? 0;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className={iconButton}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={total ? t("alertsCount", { count: total }) : t("alerts")}
        onClick={() => setOpen((value) => !value)}
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {total ? (
          <span className="absolute right-1.5 top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white ring-2 ring-paper max-lg:ring-navy">
            {total > 99 ? "99+" : total}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          role="menu"
          className="z-50 rounded-2xl border border-line bg-paper p-2 shadow-[var(--shadow-pop)] max-lg:fixed max-lg:inset-x-3 max-lg:top-[calc(env(safe-area-inset-top)+4.5rem)] lg:absolute lg:right-0 lg:mt-2 lg:w-80"
        >
          <p className="px-3 pb-2 pt-1 text-sm font-semibold">{t("alerts")}</p>
          {alerts.data?.items.length ? (
            alerts.data.items.map((item) => (
              <Link
                key={item.key}
                role="menuitem"
                href={item.href}
                onClick={() => setOpen(false)}
                className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm hover:bg-canvas"
              >
                <span>{t(`alert.${item.key}`, { count: item.count })}</span>
                <span className="rounded-md bg-red-50 px-2 py-0.5 text-xs font-bold text-red-700">{item.count}</span>
              </Link>
            ))
          ) : (
            <p className="px-3 py-6 text-center text-sm text-muted">{t("noAlerts")}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function AccountMenu({ name }: { name: string }) {
  const t = useTranslations("nav");
  const [open, setOpen] = React.useState(false);
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const onLogout = useLogout();
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("account")}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-1 rounded-xl p-1 transition hover:bg-canvas focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <Avatar name={name} size="md" className="bg-brand text-paper max-lg:ring-2 max-lg:ring-paper/20" />
        <ChevronDown className="hidden h-4 w-4 text-muted sm:block" aria-hidden="true" />
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-60 rounded-xl border border-line bg-paper p-1.5 shadow-[var(--shadow-pop)]"
        >
          <p className="truncate px-3 py-2 text-sm font-semibold">{name}</p>
          <Link
            role="menuitem"
            href="/business"
            onClick={() => setOpen(false)}
            className="block rounded-lg px-3 py-2 text-sm hover:bg-canvas"
          >
            {t("businessProfile")}
          </Link>
          <Link
            role="menuitem"
            href="/account"
            onClick={() => setOpen(false)}
            className="block rounded-lg px-3 py-2 text-sm hover:bg-canvas"
          >
            {t("account")}
          </Link>
          <button
            role="menuitem"
            type="button"
            onClick={onLogout}
            className="block w-full rounded-lg px-3 py-2 text-left text-sm text-red-700 hover:bg-red-50"
          >
            {t("logout")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function Topbar({
  membership,
  userName,
  onOpenMenu,
}: {
  membership: MembershipSummary;
  userName: string;
  onOpenMenu: () => void;
}) {
  const t = useTranslations("shell");
  const [paletteOpen, setPaletteOpen] = React.useState(false);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-line/70 bg-paper/90 px-3 backdrop-blur max-lg:border-navy max-lg:bg-navy max-lg:pt-[env(safe-area-inset-top)] max-lg:box-content sm:px-4 lg:gap-3 lg:px-6">
      <button
        type="button"
        className={cn(iconButton, "-ml-1 lg:hidden")}
        aria-label={t("openMenu")}
        onClick={onOpenMenu}
      >
        <Menu className="h-6 w-6" aria-hidden="true" />
      </button>
      <Link href="/dashboard" className="min-w-0 lg:hidden" aria-label="Daljir One">
        <BrandLogo tone="onDark" size="sm" />
      </Link>
      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        className="hidden h-11 min-w-0 flex-1 items-center gap-3 rounded-xl border border-line bg-canvas/60 px-3 text-left text-sm text-muted transition hover:border-brand/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand lg:flex lg:max-w-xl"
      >
        <Search className="h-5 w-5 shrink-0" aria-hidden="true" />
        <span className="truncate">{t("searchPlaceholder")}</span>
        <kbd className="ml-auto hidden rounded-md border border-line bg-paper px-1.5 py-0.5 text-[11px] font-semibold text-muted sm:block">
          Ctrl + K
        </kbd>
      </button>
      <div className="ml-auto flex items-center gap-0.5 lg:gap-1">
        <button
          type="button"
          className={cn(iconButton, "lg:hidden")}
          aria-label={t("searchLabel")}
          onClick={() => setPaletteOpen(true)}
        >
          <Search className="h-5 w-5" aria-hidden="true" />
        </button>
        <AlertsBell />
        <a
          href="mailto:support@daljirone.com"
          className={cn(iconButton, "hidden lg:inline-flex")}
          aria-label={t("help")}
          title={t("help")}
        >
          <CircleHelp className="h-5 w-5" aria-hidden="true" />
        </a>
        <span className="mx-1 hidden h-6 w-px bg-line lg:block" aria-hidden="true" />
        <div className="hidden lg:block">
          <LanguageMenu />
        </div>
        <AccountMenu name={userName} />
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} membership={membership} />
    </header>
  );
}
