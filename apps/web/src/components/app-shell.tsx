"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api-errors";
import { getSession } from "@/lib/auth";
import { getCurrentBusiness } from "@/lib/business";
import { activeHref } from "@/lib/navigation";
import { BottomNav } from "./shell/bottom-nav";
import { Sidebar } from "./shell/sidebar";
import { Topbar } from "./shell/topbar";

export function AppShell({ children }: { children: React.ReactNode }) {
  const common = useTranslations("common");
  const shell = useTranslations("shell");
  const session = useQuery({ queryKey: ["session"], queryFn: getSession });
  const membership = session.data?.currentMembership ?? null;
  // Loading the business also sets the currency that every price is shown in.
  const business = useQuery({ queryKey: ["business"], queryFn: getCurrentBusiness, staleTime: 60_000 });
  const pathname = usePathname() ?? "";
  const current = activeHref(pathname);
  // The phone menu belongs to the page it was opened on: leaving the page closes it.
  const [drawerFor, setDrawerFor] = React.useState<string | null>(null);
  const drawerOpen = drawerFor === pathname;
  const setDrawerOpen = React.useCallback((open: boolean) => setDrawerFor(open ? pathname : null), [pathname]);
  React.useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setDrawerOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerOpen, setDrawerOpen]);

  const sidebar =
    session.data && membership ? (
      <Sidebar
        session={session.data}
        membership={membership}
        current={current}
        onNavigate={() => setDrawerOpen(false)}
      />
    ) : (
      <div className="h-full bg-sidebar-gradient" />
    );

  return (
    <div className="min-h-screen bg-canvas lg:pl-[272px]">
      {/* Fixed, not sticky: it must fill the window however long the page is. */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[272px] lg:block">{sidebar}</aside>
      {drawerOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={shell("menu")}>
          <div className="absolute inset-0 bg-navy/50" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
          <aside className="absolute inset-y-0 left-0 w-[288px] max-w-[85vw] shadow-[var(--shadow-pop)]">
            {sidebar}
          </aside>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-col">
        {membership && session.data ? (
          <Topbar
            membership={membership}
            userName={session.data.user.fullName}
            onOpenMenu={() => setDrawerOpen(true)}
          />
        ) : (
          <div className="h-16 border-b border-line/70 bg-paper" />
        )}
        <main
          key={`${membership?.businessId}:${business.data?.currency}`}
          className="mx-auto w-full max-w-[1600px] flex-1 px-3.5 pb-[calc(env(safe-area-inset-bottom)+6.5rem)] pt-4 sm:px-4 sm:pt-5 lg:px-6 lg:py-6"
        >
          {business.isLoading ? (
            <div className="space-y-4" aria-label={common("loading")}>
              <Skeleton className="h-9 w-64" />
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {Array.from({ length: 4 }, (_, index) => (
                  <Skeleton key={index} className="h-28 rounded-2xl" />
                ))}
              </div>
              <Skeleton className="h-80 rounded-2xl" />
            </div>
          ) : null}
          {business.isError ? (
            <ErrorState
              description={errorMessage(business.error, common("error"))}
              onRetry={() => business.refetch()}
            />
          ) : null}
          {business.data ? children : null}
        </main>
      </div>
      {membership ? <BottomNav membership={membership} /> : null}
    </div>
  );
}
