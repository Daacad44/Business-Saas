"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Boxes,
  Building2,
  CalendarDays,
  Coins,
  Crown,
  FileText,
  Globe,
  Mail,
  MapPin,
  Package,
  Pencil,
  Phone,
  Receipt,
  Store,
  Truck,
  Users,
  UsersRound,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { userFacingError } from "@/lib/form-resolver";
import { getCurrentBusiness, type CurrentBusiness } from "@/lib/business";
import { formatDate } from "@/lib/format";
import { useHasPermission } from "@/lib/permissions";

type FullBusiness = CurrentBusiness & {
  phone: string | null;
  email: string | null;
  status: "ACTIVE" | "SUSPENDED" | string;
  createdAt: string;
};

type BusinessSummary = {
  counts: Record<"branches" | "warehouses" | "members" | "products" | "customers" | "suppliers", number>;
  plan: { name: string; status: string; currentPeriodEnd: string | null; trialEndsAt: string | null } | null;
};

const COUNTS: Array<{ key: keyof BusinessSummary["counts"]; icon: LucideIcon; href: string; tone: string }> = [
  { key: "branches", icon: Store, href: "/settings/locations", tone: "bg-blue-50 text-brand" },
  { key: "warehouses", icon: Warehouse, href: "/settings/locations", tone: "bg-sky-50 text-sky-600" },
  { key: "members", icon: Users, href: "/settings/team", tone: "bg-violet-50 text-violet-600" },
  { key: "products", icon: Package, href: "/inventory/products", tone: "bg-emerald-50 text-emerald-600" },
  { key: "customers", icon: UsersRound, href: "/customers", tone: "bg-amber-50 text-amber-600" },
  { key: "suppliers", icon: Truck, href: "/suppliers", tone: "bg-rose-50 text-rose-600" },
];

function Row({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-3">
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
      <dt className="w-36 shrink-0 text-sm text-muted sm:w-44">{label}</dt>
      <dd className="min-w-0 flex-1 break-words text-right text-sm font-semibold text-ink sm:text-left">{value}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line/80 bg-paper p-4 shadow-[var(--shadow-card)] sm:p-5">
      <h2 className="font-display text-lg font-bold text-ink">{title}</h2>
      <dl className="mt-1 divide-y divide-line/70">{children}</dl>
    </section>
  );
}

/** Everything about the business on one page; owners and managers can edit it from Settings. */
export function BusinessProfilePage() {
  const t = useTranslations("businessProfile");
  const types = useTranslations("onboarding.types");
  const tc = useTranslations("common");
  const locale = useLocale();
  const canEdit = useHasPermission("settings.manage");
  const business = useQuery({
    queryKey: ["business"],
    queryFn: getCurrentBusiness,
    staleTime: 60_000,
  });
  const summary = useQuery({
    queryKey: ["business", "summary"],
    queryFn: () => api<BusinessSummary>("/businesses/current/summary"),
  });

  if (business.isError) {
    return (
      <ErrorState
        description={userFacingError(business.error, tc("error"), tc("forbidden"))}
        onRetry={() => business.refetch()}
      />
    );
  }
  if (!business.data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-40 rounded-3xl" />
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    );
  }

  const data = business.data as FullBusiness;
  const none = <span className="font-normal text-muted">{t("notSet")}</span>;
  const typeLabel = types.has(data.type) ? types(data.type) : data.type;
  const month = new Date(Date.UTC(2026, data.financialYearStartMonth - 1, 1)).toLocaleDateString(
    locale === "so" ? "so-SO" : "en-US",
    { month: "long", timeZone: "UTC" },
  );
  const plan = summary.data?.plan;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <section className="relative overflow-hidden rounded-3xl bg-sidebar-gradient p-5 text-paper shadow-[var(--shadow-card)] sm:p-6">
        <div
          className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-brand/30 blur-3xl"
          aria-hidden="true"
        />
        <div className="relative flex flex-wrap items-center gap-4">
          {data.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.logoUrl}
              alt=""
              className="h-16 w-16 shrink-0 rounded-2xl bg-paper object-contain p-1.5 sm:h-20 sm:w-20"
            />
          ) : (
            <span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-brand font-display text-2xl font-bold sm:h-20 sm:w-20 sm:text-3xl">
              {data.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-2xl font-bold sm:text-3xl">{data.name}</h1>
            <p className="mt-0.5 text-sm text-paper/70">{typeLabel}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Badge variant={data.status === "ACTIVE" ? "success" : "danger"}>
                {data.status === "ACTIVE" ? t("active") : t("suspended")}
              </Badge>
              {plan ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-paper/10 px-2.5 py-0.5 text-xs font-semibold">
                  <Crown className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  {plan.name}
                </span>
              ) : null}
            </div>
          </div>
          {canEdit ? (
            <Link
              href="/settings"
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-paper px-4 text-sm font-semibold text-navy transition hover:bg-paper/90 max-sm:w-full max-sm:justify-center"
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
              {t("edit")}
            </Link>
          ) : null}
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {COUNTS.map(({ key, icon: Icon, href, tone }) => (
          <Link
            key={key}
            href={href}
            className="rounded-2xl border border-line/80 bg-paper p-3 shadow-[var(--shadow-card)] transition hover:border-brand/40 sm:p-4"
          >
            <span className={`grid h-9 w-9 place-items-center rounded-xl ${tone}`}>
              <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <p className="mt-2 text-xs font-medium text-muted">{t(`count.${key}`)}</p>
            <div className="font-display text-xl font-bold text-ink">
              {summary.data ? summary.data.counts[key].toLocaleString() : <Skeleton className="mt-1 h-6 w-10" />}
            </div>
          </Link>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title={t("contact")}>
          <Row icon={Phone} label={t("phone")} value={data.phone ?? none} />
          <Row icon={Mail} label={t("email")} value={data.email ?? none} />
          <Row icon={MapPin} label={t("address")} value={data.address ?? none} />
          <Row icon={Globe} label={t("country")} value={data.country} />
        </Section>
        <Section title={t("legal")}>
          <Row icon={Building2} label={t("legalName")} value={data.legalName ?? none} />
          <Row icon={FileText} label={t("taxNumber")} value={data.taxNumber ?? none} />
          <Row icon={CalendarDays} label={t("registered")} value={formatDate(data.createdAt)} />
        </Section>
        <Section title={t("operations")}>
          <Row icon={Coins} label={t("currency")} value={data.currency} />
          <Row icon={Globe} label={t("timezone")} value={data.timezone} />
          <Row icon={CalendarDays} label={t("financialYear")} value={month} />
          <Row
            icon={Boxes}
            label={t("valuation")}
            value={data.settings?.inventoryValuationMethod === "FIFO" ? "FIFO" : t("weightedAverage")}
          />
          <Row
            icon={Receipt}
            label={t("lowStockAlerts")}
            value={data.settings?.lowStockAlerts === false ? t("off") : t("on")}
          />
        </Section>
        <Section title={t("subscription")}>
          <Row icon={Crown} label={t("plan")} value={plan?.name ?? none} />
          <Row
            icon={Receipt}
            label={t("planStatus")}
            value={
              plan
                ? t.has(`planStatusLabel.${plan.status}`)
                  ? t(`planStatusLabel.${plan.status}`)
                  : plan.status
                : none
            }
          />
          <Row
            icon={CalendarDays}
            label={plan?.trialEndsAt && plan.status === "TRIALING" ? t("trialEnds") : t("renews")}
            value={
              plan?.status === "TRIALING" && plan.trialEndsAt
                ? formatDate(plan.trialEndsAt)
                : plan?.currentPeriodEnd
                  ? formatDate(plan.currentPeriodEnd)
                  : none
            }
          />
          {canEdit ? (
            <div className="pt-3">
              <Link href="/settings/subscription" className="text-sm font-semibold text-brand hover:underline">
                {t("managePlan")}
              </Link>
            </div>
          ) : null}
        </Section>
      </div>
    </div>
  );
}
