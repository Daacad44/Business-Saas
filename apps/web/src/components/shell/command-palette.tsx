"use client";

import type { MembershipSummary } from "@daljir/types";
import { useQuery } from "@tanstack/react-query";
import { CornerDownLeft, FileText, Package, Search, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { listCustomers } from "@/features/customers/api";
import { listProducts } from "@/features/inventory/api";
import { visibleGroups } from "@/lib/navigation";
import { cn } from "@/lib/utils";

type Result = { id: string; kind: "page" | "product" | "customer"; label: string; hint?: string; href: string };

function useDebounced<T>(value: T, delay = 250) {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

const ICONS = { page: FileText, product: Package, customer: User } as const;

/**
 * Ctrl+K: jump to any page the member may open, or find a product or a
 * customer by name, SKU, barcode or phone. Searches only what the member
 * may see; the API checks again.
 */
export function CommandPalette({
  open,
  onClose,
  membership,
}: {
  open: boolean;
  onClose: () => void;
  membership: MembershipSummary;
}) {
  // Mounted fresh each time it opens, so the search starts empty.
  return open ? <PaletteDialog onClose={onClose} membership={membership} /> : null;
}

function PaletteDialog({ onClose, membership }: { onClose: () => void; membership: MembershipSummary }) {
  const t = useTranslations("shell");
  const tn = useTranslations("nav");
  const router = useRouter();
  const [term, setTerm] = React.useState("");
  const [active, setActive] = React.useState(0);
  const query = useDebounced(term.trim());
  const inputRef = React.useRef<HTMLInputElement>(null);
  const can = (key: string) => membership.permissions.includes(key as never);

  React.useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const products = useQuery({
    queryKey: ["palette", "products", query],
    queryFn: () => listProducts({ search: query, page: 1, pageSize: 5 }),
    enabled: query.length >= 2 && can("inventory.read"),
  });
  const customers = useQuery({
    queryKey: ["palette", "customers", query],
    queryFn: () => listCustomers({ search: query, page: 1, pageSize: 5 }),
    enabled: query.length >= 2 && can("customers.read"),
  });

  const needle = term.trim().toLowerCase();
  const pages: Result[] = visibleGroups(membership)
    .flatMap((group) =>
      group.items.map((item) => ({
        id: item.href,
        kind: "page" as const,
        label: tn(item.key),
        hint: group.items.length > 1 ? tn(group.key) : undefined,
        href: item.href,
      })),
    )
    .filter((page) => !needle || `${page.label} ${page.hint ?? ""}`.toLowerCase().includes(needle))
    .slice(0, needle ? 8 : 6);
  const results: Result[] = [
    ...pages,
    ...(products.data?.data ?? []).map((product) => ({
      id: `p-${product.id}`,
      kind: "product" as const,
      label: product.name,
      hint: product.sku ?? undefined,
      href: `/inventory/products/${product.id}`,
    })),
    ...(customers.data?.data ?? []).map((customer) => ({
      id: `c-${customer.id}`,
      kind: "customer" as const,
      label: customer.fullName,
      hint: customer.phone ?? undefined,
      href: `/customers/${customer.id}`,
    })),
  ];

  function go(result: Result | undefined) {
    if (!result) return;
    onClose();
    router.push(result.href);
  }

  const searching = products.isFetching || customers.isFetching;
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-navy/40 p-4 pt-[12vh]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("searchLabel")}
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-line bg-paper shadow-[var(--shadow-pop)]"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((index) => Math.min(index + 1, results.length - 1));
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((index) => Math.max(index - 1, 0));
          }
          if (event.key === "Enter") {
            event.preventDefault();
            go(results[active]);
          }
        }}
      >
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="h-5 w-5 text-muted" aria-hidden="true" />
          <input
            ref={inputRef}
            value={term}
            onChange={(event) => {
              setTerm(event.target.value);
              setActive(0);
            }}
            placeholder={t("searchPlaceholder")}
            aria-label={t("searchLabel")}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={results[active] ? `palette-${results[active]!.id}` : undefined}
            className="h-14 flex-1 bg-transparent text-sm focus:outline-none"
          />
          <kbd className="rounded-md border border-line px-1.5 py-0.5 text-[11px] text-muted">Esc</kbd>
        </div>
        <ul id="palette-results" role="listbox" className="max-h-[50vh] overflow-y-auto p-2">
          {results.map((result, index) => {
            const Icon = ICONS[result.kind];
            return (
              <li
                key={result.id}
                id={`palette-${result.id}`}
                role="option"
                aria-selected={index === active}
                onMouseEnter={() => setActive(index)}
                onClick={() => go(result)}
                className={cn(
                  "flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm",
                  index === active ? "bg-brand/[0.07] text-ink" : "text-ink",
                )}
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-canvas text-muted">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{result.label}</span>
                  <span className="block truncate text-xs text-muted">
                    {t(`kind.${result.kind}`)}
                    {result.hint ? ` · ${result.hint}` : ""}
                  </span>
                </span>
                {index === active ? <CornerDownLeft className="h-4 w-4 text-muted" aria-hidden="true" /> : null}
              </li>
            );
          })}
          {!results.length ? (
            <li className="px-3 py-8 text-center text-sm text-muted">{searching ? t("searching") : t("noMatches")}</li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}
