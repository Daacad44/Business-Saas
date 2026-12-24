"use client";

import type { MembershipSummary } from "@daljir/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Plus, Store } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api-errors";
import { switchBusiness } from "@/lib/auth";
import { homePath } from "@/lib/navigation";

function BusinessLogo({ membership }: { membership: MembershipSummary }) {
  if (membership.logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- tenant logos live on arbitrary https hosts
    return <img src={membership.logoUrl} alt="" className="h-8 w-8 rounded-lg object-cover" />;
  }
  return (
    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand/10 text-brand">
      <Store className="h-4 w-4" aria-hidden="true" />
    </span>
  );
}

export function BusinessSwitcher({
  memberships,
  current,
}: {
  memberships: MembershipSummary[];
  current: MembershipSummary;
}) {
  const t = useTranslations("switcher");
  const router = useRouter();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const change = useMutation({
    mutationFn: switchBusiness,
    onSuccess: (session) => {
      setOpen(false);
      // Nothing loaded for the previous business may survive the switch.
      queryClient.clear();
      queryClient.setQueryData(["session"], session);
      if (session.currentMembership) router.push(homePath(session.currentMembership));
    },
    onError: (error) => toast({ title: errorMessage(error, t("failed")), variant: "error" }),
  });

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-label={t("label", { name: current.businessName })}
        onClick={() => setOpen((value) => !value)}
        className="flex max-w-full items-center gap-3 rounded-2xl border border-line bg-paper px-3 py-2 text-left hover:border-ink focus:outline-none focus:ring-2 focus:ring-brand"
      >
        <BusinessLogo membership={current} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-ink">{current.businessName}</span>
          <span className="block truncate text-xs text-muted">{current.roleName}</span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
      </button>

      {open ? (
        <div className="absolute left-0 z-40 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-line bg-paper p-2 shadow-lg">
          <ul className="max-h-72 overflow-y-auto">
            {memberships.map((membership) => {
              const active = membership.businessId === current.businessId;
              const suspended = membership.businessStatus === "SUSPENDED";
              return (
                <li key={membership.id}>
                  <button
                    type="button"
                    aria-current={active ? "true" : undefined}
                    disabled={active || suspended || change.isPending}
                    onClick={() => change.mutate(membership.businessId)}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left enabled:hover:bg-canvas focus:outline-none focus:ring-2 focus:ring-brand"
                  >
                    <BusinessLogo membership={membership} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">{membership.businessName}</span>
                      <span className="block truncate text-xs text-muted">
                        {suspended ? t("suspended") : membership.roleName}
                      </span>
                    </span>
                    {active ? <Check className="h-4 w-4 text-brand" aria-hidden="true" /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
          <Link
            href="/onboarding?new=1"
            onClick={() => setOpen(false)}
            className="mt-1 flex items-center gap-3 rounded-xl border-t border-line px-3 py-3 text-sm font-semibold text-brand hover:bg-canvas"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t("create")}
          </Link>
        </div>
      ) : null}
    </div>
  );
}
