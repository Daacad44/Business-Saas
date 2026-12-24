"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ErrorState } from "@/components/ui/error-state";
import { errorMessage } from "@/lib/api-errors";
import { getSession, logout } from "@/lib/auth";
import { getCurrentBusiness } from "@/lib/business";
import { activeHref, visibleGroups } from "@/lib/navigation";
import { BusinessSwitcher } from "./business-switcher";
import { LanguageSwitcher } from "./language-switcher";
import { Button } from "./ui/button";
import { BrandLogo } from "@/components/brand-logo";

function linkClass(active: boolean) {
  return `block whitespace-nowrap rounded-full px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-paper ${
    active ? "bg-brand text-paper shadow-sm" : "text-paper/75 hover:bg-paper/10 hover:text-paper"
  }`;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations("nav");
  const meta = useTranslations("meta");
  const common = useTranslations("common");
  const router = useRouter();
  const queryClient = useQueryClient();
  const session = useQuery({ queryKey: ["session"], queryFn: getSession });
  const membership = session.data?.currentMembership ?? null;
  // Loading the business also sets the currency that every price is shown in.
  const business = useQuery({ queryKey: ["business"], queryFn: getCurrentBusiness, staleTime: 60_000 });

  const current = activeHref(usePathname() ?? "");
  const groups = membership ? visibleGroups(membership) : [];
  const activeGroup = groups.find((group) => group.items.some((item) => item.href === current));

  async function onLogout() {
    try {
      await logout();
    } finally {
      // The next person to sign in on this device must not see cached data.
      queryClient.clear();
    }
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="bg-navy text-paper lg:border-r lg:border-paper/10">
        <div className="px-5 pb-4 pt-5">
          <Link href="/dashboard" aria-label={meta("product")}>
            <BrandLogo tone="onDark" tagline={meta("tagline")} />
          </Link>
        </div>
        <nav aria-label={t("main")} className="flex gap-1 overflow-x-auto px-3 pb-4 lg:flex-col lg:overflow-visible">
          {groups.map((group) => {
            const expanded = group === activeGroup && group.items.length > 1;
            return (
              <div key={group.key} className="flex gap-1 lg:block">
                <Link
                  href={group.items[0].href}
                  aria-current={group === activeGroup && !expanded ? "page" : undefined}
                  className={linkClass(group === activeGroup)}
                >
                  {t(group.key)}
                </Link>
                {expanded ? (
                  <ul className="flex gap-1 lg:my-1 lg:ml-4 lg:block lg:border-l lg:border-paper/15 lg:pl-2">
                    {group.items.map((item) => (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          aria-current={item.href === current ? "page" : undefined}
                          className={`block whitespace-nowrap rounded-full px-3 py-2 text-sm lg:py-1.5 ${
                            item.href === current ? "font-semibold text-accent" : "text-paper/70 hover:text-paper"
                          }`}
                        >
                          {t(item.key)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </nav>
      </aside>
      <div className="min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          {membership && session.data ? (
            <BusinessSwitcher memberships={session.data.memberships} current={membership} />
          ) : (
            <span />
          )}
          <div className="flex items-center gap-3">
            <LanguageSwitcher />
            <Link href="/account" className="text-sm font-semibold text-brand">
              {t("account")}
            </Link>
            <Button variant="secondary" size="sm" onClick={onLogout}>
              {t("logout")}
            </Button>
          </div>
        </header>
        <main
          key={`${membership?.businessId}:${business.data?.currency}`}
          className="mx-auto w-full max-w-6xl px-4 py-8"
        >
          {business.isLoading ? <p className="text-muted">{common("loading")}</p> : null}
          {business.isError ? (
            <ErrorState
              description={errorMessage(business.error, common("error"))}
              onRetry={() => business.refetch()}
            />
          ) : null}
          {business.data ? children : null}
        </main>
      </div>
    </div>
  );
}
