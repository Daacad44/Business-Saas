"use client";

import type { MembershipSummary, SessionPayload } from "@daljir/types";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Crown } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { BrandLogo } from "@/components/brand-logo";
import { BusinessSwitcher } from "@/components/business-switcher";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { visibleGroups } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { NAV_ICONS } from "./nav-icons";
import { UserCard } from "./user-card";

type SubscriptionBrief = { status: string; currentPeriodEnd: string | null; plan: { name: string } };

/** The plan the business is on, for people who manage settings. */
function PlanCard() {
  const t = useTranslations("shell");
  const subscription = useQuery({
    queryKey: ["subscription"],
    queryFn: () => api<SubscriptionBrief>("/subscriptions/current"),
    staleTime: 300_000,
  });
  if (!subscription.data) return null;
  const { plan, currentPeriodEnd } = subscription.data;
  return (
    <Link
      href="/settings/subscription"
      className="flex items-center gap-3 rounded-xl border border-paper/10 bg-paper/[0.06] px-3 py-2.5 text-paper transition hover:bg-paper/10 focus:outline-none focus:ring-2 focus:ring-accent"
    >
      <Crown className="h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{t("plan", { name: plan.name })}</span>
        <span className="block truncate text-xs text-paper/60">
          {currentPeriodEnd ? t("activeUntil", { date: formatDate(currentPeriodEnd) }) : t("planActive")}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-paper/50" aria-hidden="true" />
    </Link>
  );
}

export function Sidebar({
  session,
  membership,
  current,
  onNavigate,
}: {
  session: SessionPayload;
  membership: MembershipSummary;
  current: string | undefined;
  /** Called after a link is followed (closes the drawer on phones). */
  onNavigate?: () => void;
}) {
  const t = useTranslations("nav");
  const meta = useTranslations("meta");
  const groups = visibleGroups(membership);
  const activeGroup = groups.find((group) => group.items.some((item) => item.href === current))?.key;
  // Groups the member opened or closed by hand; otherwise the group of the current page is open.
  const [toggled, setToggled] = React.useState<Map<string, boolean>>(() => new Map());
  const isOpen = (key: string) => toggled.get(key) ?? key === activeGroup;
  const toggle = (key: string) => setToggled((previous) => new Map(previous).set(key, !isOpen(key)));

  return (
    <div className="flex h-full flex-col bg-sidebar-gradient text-paper">
      <div className="px-5 pb-3 pt-5">
        <Link href="/dashboard" aria-label={meta("product")} onClick={onNavigate}>
          <BrandLogo tone="onDark" size="md" />
        </Link>
      </div>
      <div className="px-3 pb-3">
        <BusinessSwitcher memberships={session.memberships} current={membership} tone="dark" />
      </div>
      <nav aria-label={t("main")} className="sidebar-scroll flex-1 overflow-y-auto px-3 pb-4">
        <ul className="space-y-0.5">
          {groups.map((group) => {
            const Icon = NAV_ICONS[group.key];
            const isActive = group.key === activeGroup;
            const single = group.items.length === 1;
            const expanded = !single && isOpen(group.key);
            const rowClass = cn(
              "group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent",
              isActive
                ? "bg-brand text-paper shadow-[0_8px_20px_-10px_rgb(7_87_248/0.9)]"
                : "text-paper/80 hover:bg-paper/[0.07] hover:text-paper",
            );
            const content = (
              <>
                {Icon ? <Icon className="h-5 w-5 shrink-0" aria-hidden="true" /> : null}
                <span className="flex-1 truncate text-left">{t(group.key)}</span>
                {single ? null : expanded ? (
                  <ChevronDown className="h-4 w-4 shrink-0 opacity-80" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
                )}
              </>
            );
            return (
              <li key={group.key}>
                {single ? (
                  <Link
                    href={group.items[0]!.href}
                    onClick={onNavigate}
                    aria-current={isActive ? "page" : undefined}
                    className={rowClass}
                  >
                    {content}
                  </Link>
                ) : (
                  <button type="button" className={rowClass} aria-expanded={expanded} onClick={() => toggle(group.key)}>
                    {content}
                  </button>
                )}
                {expanded ? (
                  <ul className="mb-1 mt-1 space-y-0.5 pl-6">
                    {group.items.map((item) => {
                      const here = item.href === current;
                      return (
                        <li key={item.href}>
                          <Link
                            href={item.href}
                            onClick={onNavigate}
                            aria-current={here ? "page" : undefined}
                            className={cn(
                              "flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                              here ? "font-semibold text-paper" : "text-paper/65 hover:text-paper",
                            )}
                          >
                            <span
                              className={cn("h-1.5 w-1.5 shrink-0 rounded-full", here ? "bg-accent" : "bg-paper/35")}
                              aria-hidden="true"
                            />
                            <span className="truncate">{t(item.key)}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="space-y-3 border-t border-paper/10 p-3">
        {membership.permissions.includes("settings.manage") ? <PlanCard /> : null}
        <UserCard user={session.user} roleName={membership.roleName} onNavigate={onNavigate} />
      </div>
    </div>
  );
}
