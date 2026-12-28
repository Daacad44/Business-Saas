"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { getDebtReminders, setupDebtReminders } from "@/features/customers/api";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";

/** Debt reminders in one click: before due, on the day, and when overdue, by WhatsApp or SMS. */
export function DebtRemindersCard() {
  const t = useTranslations("debts.reminders");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const allowed = useHasPermission("automation.manage");
  const status = useQuery({ queryKey: ["debt-reminders"], queryFn: getDebtReminders, enabled: allowed });
  const save = useMutation({
    mutationFn: setupDebtReminders,
    onSuccess: (data) => {
      queryClient.setQueryData(["debt-reminders"], data);
      toast({ variant: "success", title: data.enabled ? t("on") : t("off") });
    },
    onError: (error) => toast({ variant: "error", title: userFacingError(error, tc("error"), tc("forbidden")) }),
  });
  if (!allowed || !status.data) return null;
  const data = status.data;
  const channel = data.channel ?? "WHATSAPP";

  return (
    <section className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-line/80 bg-paper p-4 shadow-[var(--shadow-card)]">
      <span
        className={cn(
          "grid h-10 w-10 shrink-0 place-items-center rounded-xl",
          data.enabled ? "bg-emerald-50 text-emerald-600" : "bg-amber-50 text-amber-600",
        )}
      >
        <BellRing className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold text-ink">{data.enabled ? t("titleOn") : t("titleOff")}</h2>
        <p className="text-sm text-muted">{t("body")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
        <div className="flex gap-1 rounded-xl bg-canvas p-1" role="radiogroup" aria-label={t("channel")}>
          {(["WHATSAPP", "SMS"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={channel === option}
              disabled={save.isPending}
              onClick={() => save.mutate({ channel: option, enabled: data.enabled || !data.configured })}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-semibold transition",
                channel === option ? "bg-paper text-ink shadow-sm" : "text-muted",
              )}
            >
              {option === "WHATSAPP" ? "WhatsApp" : "SMS"}
            </button>
          ))}
        </div>
        <Button
          size="sm"
          variant={data.enabled ? "secondary" : "primary"}
          disabled={save.isPending}
          onClick={() => save.mutate({ channel, enabled: !data.enabled })}
        >
          {data.enabled ? t("turnOff") : t("turnOn")}
        </Button>
        {data.configured ? (
          <Link href="/automation" className="text-xs font-semibold text-brand hover:underline">
            {t("edit")}
          </Link>
        ) : null}
      </div>
    </section>
  );
}
