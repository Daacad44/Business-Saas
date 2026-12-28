"use client";

import type { TrustGrade, TrustReason } from "@daljir/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ShieldCheck, ShieldAlert, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { getCustomerTrust, updateCreditLimit } from "../api";

const VARIANT: Record<TrustGrade, "success" | "warning" | "danger" | "neutral"> = {
  GOOD: "success",
  FAIR: "warning",
  RISKY: "danger",
  NEW: "neutral",
};

/** Aamin / Dhexdhexaad / Khatar / Cusub, with the score when there is one. */
export function TrustBadge({ grade, score }: { grade: TrustGrade; score?: number | null }) {
  const t = useTranslations("customers.trust");
  return (
    <Badge variant={VARIANT[grade]}>
      {t(`grade.${grade}`)}
      {typeof score === "number" ? ` · ${score}` : ""}
    </Badge>
  );
}

function useReasonText() {
  const t = useTranslations("customers.trust.reason");
  return (reason: TrustReason) => {
    switch (reason.code) {
      case "NEW":
        return t("NEW");
      case "ON_TIME":
        return t("ON_TIME", { count: reason.count });
      case "LATE":
        return t("LATE", { count: reason.count, days: reason.averageDays });
      case "OVERDUE":
        return t("OVERDUE", { count: reason.count, amount: formatMoney(reason.amount), days: reason.days });
    }
  };
}

/** On the customer page: grade, why, and a credit limit that fits how they pay. */
export function TrustCard({ customerId }: { customerId: string }) {
  const t = useTranslations("customers.trust");
  const tc = useTranslations("common");
  const reasonText = useReasonText();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const canUpdate = useHasPermission("customers.update");
  const trust = useQuery({ queryKey: ["customers", customerId, "trust"], queryFn: () => getCustomerTrust(customerId) });
  const apply = useMutation({
    mutationFn: (limit: string) => updateCreditLimit(customerId, Number(limit)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["customers", customerId] });
      toast({ variant: "success", title: t("limitApplied") });
    },
    onError: (error) => toast({ variant: "error", title: userFacingError(error, tc("error"), tc("forbidden")) }),
  });

  if (trust.isLoading) return <Skeleton className="h-32 w-full rounded-2xl" />;
  if (!trust.data) return null;
  const data = trust.data;
  const Icon = data.grade === "RISKY" ? ShieldAlert : data.grade === "NEW" ? Sparkles : ShieldCheck;
  const changes = data.suggestedLimit !== null && Number(data.suggestedLimit) !== Number(data.creditLimit);

  return (
    <section className="rounded-2xl border border-line/80 bg-paper p-4 shadow-[var(--shadow-card)] sm:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <span
          className={cn(
            "grid h-11 w-11 shrink-0 place-items-center rounded-xl",
            data.grade === "GOOD" && "bg-emerald-50 text-emerald-600",
            data.grade === "FAIR" && "bg-amber-50 text-amber-600",
            data.grade === "RISKY" && "bg-red-50 text-red-600",
            data.grade === "NEW" && "bg-canvas text-muted",
          )}
        >
          <Icon className="h-6 w-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold text-ink">{t("title")}</h2>
            <TrustBadge grade={data.grade} score={data.score} />
          </div>
          <ul className="mt-2 space-y-1 text-sm text-muted">
            {data.reasons.map((reason) => (
              <li key={reason.code}>• {reasonText(reason)}</li>
            ))}
          </ul>
        </div>
        {data.suggestedLimit !== null ? (
          <div className="rounded-xl bg-canvas px-3 py-2 text-right max-sm:w-full max-sm:text-left">
            <p className="text-xs text-muted">{t("suggested")}</p>
            <p className="font-display text-lg font-bold text-ink">{formatMoney(data.suggestedLimit)}</p>
            {canUpdate && changes ? (
              <Button
                size="sm"
                variant="secondary"
                className="mt-1"
                disabled={apply.isPending}
                onClick={() => apply.mutate(data.suggestedLimit!)}
              >
                {t("apply")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** In POS, under the customer: says so before credit goes to someone who pays late. */
export function CustomerTrustNotice({ customerId, onAccount }: { customerId: string | null; onAccount: boolean }) {
  const t = useTranslations("customers.trust");
  const reasonText = useReasonText();
  const trust = useQuery({
    queryKey: ["customers", customerId, "trust"],
    queryFn: () => getCustomerTrust(customerId!),
    enabled: Boolean(customerId),
    staleTime: 60_000,
  });
  if (!customerId || !trust.data) return null;
  const data = trust.data;
  const warn = data.grade === "RISKY" || (onAccount && data.grade === "FAIR");
  if (!warn) {
    return (
      <div className="mt-2 flex items-center gap-2 text-xs text-muted">
        <TrustBadge grade={data.grade} score={data.score} />
        {data.grade !== "NEW" ? (
          <span>
            {t("availableShort", {
              amount: formatMoney(Math.max(0, Number(data.creditLimit) - Number(data.outstanding))),
            })}
          </span>
        ) : null}
      </div>
    );
  }
  const reason = data.reasons.find((row) => row.code === "OVERDUE") ?? data.reasons.find((row) => row.code === "LATE");
  return (
    <div
      role="alert"
      className={cn(
        "mt-2 flex items-start gap-2 rounded-xl border p-3 text-sm",
        data.grade === "RISKY"
          ? "border-red-200 bg-red-50 text-red-800"
          : "border-amber-200 bg-amber-50 text-amber-800",
      )}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div>
        <p className="font-semibold">{data.grade === "RISKY" ? t("warnRisky") : t("warnFair")}</p>
        {reason ? <p className="mt-0.5">{reasonText(reason)}</p> : null}
      </div>
    </div>
  );
}
