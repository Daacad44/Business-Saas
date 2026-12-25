"use client";

import type { AuthUser } from "@daljir/types";
import { useQueryClient } from "@tanstack/react-query";
import { LogOut, MoreVertical, UserCog } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Avatar } from "@/components/ui/avatar";
import { logout } from "@/lib/auth";
import { useDismiss } from "./use-dismiss";

export function useLogout() {
  const router = useRouter();
  const queryClient = useQueryClient();
  return async () => {
    try {
      await logout();
    } finally {
      // The next person to sign in on this device must not see cached data.
      queryClient.clear();
    }
    router.push("/login");
    router.refresh();
  };
}

export function UserCard({
  user,
  roleName,
  onNavigate,
}: {
  user: AuthUser;
  roleName: string;
  onNavigate?: () => void;
}) {
  const t = useTranslations("nav");
  const [open, setOpen] = React.useState(false);
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const onLogout = useLogout();
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-paper transition hover:bg-paper/[0.07] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <Avatar name={user.fullName} size="md" className="bg-brand text-paper" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{user.fullName}</span>
          <span className="block truncate text-xs text-paper/60">{roleName}</span>
        </span>
        <MoreVertical className="h-4 w-4 shrink-0 text-paper/60" aria-hidden="true" />
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute bottom-full left-0 right-0 z-50 mb-2 rounded-xl border border-line bg-paper p-1.5 text-ink shadow-[var(--shadow-pop)]"
        >
          <Link
            role="menuitem"
            href="/account"
            onClick={() => {
              setOpen(false);
              onNavigate?.();
            }}
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-canvas"
          >
            <UserCog className="h-4 w-4 text-muted" aria-hidden="true" />
            {t("account")}
          </Link>
          <button
            role="menuitem"
            type="button"
            onClick={onLogout}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-700 hover:bg-red-50"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            {t("logout")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
