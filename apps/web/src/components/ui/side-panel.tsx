"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A details card beside a list (wide screens) or over it (narrow ones).
 * Escape closes it; focus moves to it when it opens.
 */
export function SidePanel({
  title,
  open,
  onClose,
  children,
  className,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  const tc = useTranslations("common");
  const ref = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    if (!open) return;
    ref.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <>
      <div className="fixed inset-0 z-40 bg-navy/30 xl:hidden" onClick={onClose} aria-hidden="true" />
      <aside
        ref={ref}
        tabIndex={-1}
        aria-label={title}
        className={cn(
          "fixed inset-y-0 right-0 z-50 w-full max-w-sm overflow-y-auto bg-paper p-5 shadow-[var(--shadow-pop)] focus:outline-none",
          "xl:sticky xl:top-20 xl:z-auto xl:max-h-[calc(100vh-6rem)] xl:w-auto xl:max-w-none xl:rounded-2xl xl:border xl:border-line/80 xl:shadow-[var(--shadow-card)]",
          className,
        )}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={tc("close")}
            className="rounded-lg p-1.5 text-muted hover:bg-canvas hover:text-ink focus:outline-none focus:ring-2 focus:ring-brand"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {children}
      </aside>
    </>
  );
}
