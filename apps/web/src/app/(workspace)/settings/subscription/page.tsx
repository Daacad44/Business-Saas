"use client";

import type { ModuleKey, SubscriptionStatus } from "@daljir/types";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ErrorState } from "@/components/ui/error-state";
import { Card } from "@/components/ui/form";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/api-errors";
import { formatDate, formatMoney } from "@/lib/format";

const RESOURCES = ["users", "branches", "warehouses", "products"] as const;
type Resource = (typeof RESOURCES)[number];

type SubscriptionView = {
  status: SubscriptionStatus;
  access: "ACTIVE" | "GRACE" | "READ_ONLY";
  startedAt: string;
  currentPeriodEnd: string | null;
  plan: {
    name: string;
    monthlyPrice: string;
    currency: string;
    limits: Record<Resource, number | null>;
    features: ModuleKey[];
  };
  usage: Record<Resource, number>;
};

export default function SubscriptionPage() {
  const t = useTranslations("subscription");
  const common = useTranslations("common");
  const query = useQuery({
    queryKey: ["subscription"],
    queryFn: () => api<SubscriptionView>("/subscriptions/current"),
  });

  if (query.isLoading) return <p className="text-muted">{common("loading")}</p>;
  if (query.isError || !query.data) {
    return <ErrorState description={errorMessage(query.error, common("error"))} onRetry={() => query.refetch()} />;
  }
  const { plan, usage, access, currentPeriodEnd, startedAt } = query.data;

  return (
    <div className="space-y-6">
      <h1 className="font-display text-4xl">{t("title")}</h1>
      {access === "ACTIVE" ? null : (
        <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {t(`access.${access}`)}
        </p>
      )}
      <Card>
        <p className="text-sm text-muted">{t("plan")}</p>
        <p className="mt-1 font-display text-3xl">{plan.name}</p>
        <p className="mt-1 text-sm">
          {t("price", { price: formatMoney(plan.monthlyPrice, { currency: plan.currency }) })}
        </p>
        <p className="mt-1 text-sm text-muted">
          {currentPeriodEnd
            ? t("until", { date: formatDate(currentPeriodEnd) })
            : t("since", { date: formatDate(startedAt) })}
        </p>
      </Card>
      <Card>
        <h2 className="font-display text-2xl">{t("usage")}</h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-4">
          {RESOURCES.map((resource) => (
            <div key={resource}>
              <dt className="text-sm text-muted">{t(`resource.${resource}`)}</dt>
              <dd className="font-display text-2xl">
                {usage[resource]}
                <span className="text-base text-muted"> / {plan.limits[resource] ?? t("unlimited")}</span>
              </dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
