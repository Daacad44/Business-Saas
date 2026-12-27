"use client";

import { useQuery } from "@tanstack/react-query";
import { Building2, ChevronDown, ChevronRight, CircleHelp, Globe, LogOut, UserCog } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import * as React from "react";
import { setLocale } from "@/app/actions/locale";
import { BusinessSwitcher } from "@/components/business-switcher";
import { Avatar } from "@/components/ui/avatar";
import { getSession } from "@/lib/auth";
import { visibleGroups } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { NAV_ICONS } from "./nav-icons";
import { useLogout } from "./user-card";

const row =
  "flex w-full items-center gap-3 px-4 py-3.5 text-left text-[15px] font-medium text-ink transition active:bg-canvas focus:outline-none focus-visible:bg-canvas";

/** Every module on one page, for phones (desktop has the sidebar). */
export function MenuPage() {
  const t = useTranslations("nav");
  const m = useTranslations("mobile");
  const shell = useTranslations("shell");
  const locale = useLocale();
  const router = useRouter();
  const onLogout = useLogout();
  const session = useQuery({ queryKey: ["session"], queryFn: getSession });
  const [open, setOpen] = React.useState<string | null>(null);
  const membership = session.data?.currentMembership;
  if (!session.data || !membership) return null;
  const groups = visibleGroups(membership);

  async function switchLanguage() {
    await setLocale(locale === "so" ? "en" : "so");
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <section className="relative z-20 rounded-3xl bg-sidebar-gradient p-4 text-paper shadow-[var(--shadow-card)]">
        <div className="flex items-center gap-3">
          <Avatar name={session.data.user.fullName} size="lg" className="bg-brand text-paper ring-2 ring-paper/20" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-lg font-bold">{session.data.user.fullName}</p>
            <span className="mt-0.5 inline-flex rounded-full bg-brand/90 px-2.5 py-0.5 text-xs font-semibold">
              {membership.roleName}
            </span>
          </div>
          <Link
            href="/account"
            aria-label={t("account")}
            className="grid h-10 w-10 place-items-center rounded-xl bg-paper/10 transition active:bg-paper/20"
          >
            <UserCog className="h-5 w-5" aria-hidden="true" />
          </Link>
        </div>
        <div className="mt-4">
          <BusinessSwitcher memberships={session.data.memberships} current={membership} tone="dark" />
        </div>
        <Link
          href="/business"
          className="mt-3 flex items-center justify-between rounded-xl bg-paper/10 px-3 py-2.5 text-sm font-semibold transition active:bg-paper/20"
        >
          <span className="flex items-center gap-2">
            <Building2 className="h-4 w-4" aria-hidden="true" />
            {t("businessProfile")}
          </span>
          <ChevronRight className="h-4 w-4 opacity-70" aria-hidden="true" />
        </Link>
      </section>

      <nav
        aria-label={t("main")}
        className="overflow-hidden rounded-3xl border border-line bg-paper shadow-[var(--shadow-card)]"
      >
        <ul className="divide-y divide-line/70">
          {groups.map((group) => {
            const Icon = NAV_ICONS[group.key];
            const single = group.items.length === 1;
            const expanded = open === group.key;
            const content = (
              <>
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">
                  {Icon ? <Icon className="h-5 w-5" aria-hidden="true" /> : null}
                </span>
                <span className="flex-1 truncate">{t(group.key)}</span>
                {single ? (
                  <ChevronRight className="h-5 w-5 text-muted" aria-hidden="true" />
                ) : (
                  <ChevronDown
                    className={cn("h-5 w-5 text-muted transition", expanded && "rotate-180")}
                    aria-hidden="true"
                  />
                )}
              </>
            );
            return (
              <li key={group.key}>
                {single ? (
                  <Link href={group.items[0]!.href} className={row}>
                    {content}
                  </Link>
                ) : (
                  <button
                    type="button"
                    className={row}
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : group.key)}
                  >
                    {content}
                  </button>
                )}
                {expanded ? (
                  <ul className="grid grid-cols-2 gap-2 bg-canvas/60 px-4 pb-4 pt-1">
                    {group.items.map((item) => (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          className="flex min-h-12 items-center rounded-xl border border-line bg-paper px-3 py-2 text-sm font-semibold text-ink transition active:bg-canvas"
                        >
                          {t(item.key)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      </nav>

      <section className="overflow-hidden rounded-3xl border border-line bg-paper shadow-[var(--shadow-card)]">
        <ul className="divide-y divide-line/70">
          <li>
            <button type="button" className={row} onClick={switchLanguage}>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-canvas text-ink">
                <Globe className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="flex-1">{shell("language")}</span>
              <span className="text-sm font-semibold text-brand">
                {shell(`languages.${locale === "so" ? "so" : "en"}`)}
              </span>
            </button>
          </li>
          <li>
            <a href="mailto:support@daljirone.com" className={row}>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-canvas text-ink">
                <CircleHelp className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="flex-1">{shell("help")}</span>
              <ChevronRight className="h-5 w-5 text-muted" aria-hidden="true" />
            </a>
          </li>
          <li>
            <button type="button" className={cn(row, "text-red-700")} onClick={onLogout}>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-red-50 text-red-700">
                <LogOut className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="flex-1">{t("logout")}</span>
            </button>
          </li>
        </ul>
      </section>
      <p className="pb-2 text-center text-xs text-muted">{m("version")}</p>
    </div>
  );
}
