"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Send, Sunrise } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { getMorningBrief, saveMorningBrief, sendMorningBriefNow, type BriefChannel } from "../api";

/** The morning brief (07:00, yesterday's figures) and how to ask the assistant on WhatsApp. */
export function MorningBriefCard() {
  const t = useTranslations("assistant.brief");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const allowed = useHasPermission("reports.read");
  const settings = useQuery({ queryKey: ["morning-brief"], queryFn: getMorningBrief, enabled: allowed });
  const save = useMutation({
    mutationFn: saveMorningBrief,
    onSuccess: (data) => {
      queryClient.setQueryData(["morning-brief"], data);
      toast({ variant: "success", title: data.enabled ? t("on") : t("off") });
    },
    onError: (error) => toast({ variant: "error", title: userFacingError(error, tc("error"), tc("forbidden")) }),
  });
  const sendNow = useMutation({
    mutationFn: sendMorningBriefNow,
    onSuccess: (result) =>
      toast({ variant: "success", title: result.channel === "WHATSAPP" ? t("sentWhatsApp") : t("sentEmail") }),
    onError: (error) => toast({ variant: "error", title: userFacingError(error, tc("error"), tc("forbidden")) }),
  });

  if (!allowed) return null;
  if (!settings.data) return <Skeleton className="h-40 w-full rounded-2xl" />;
  const data = settings.data;
  const choose = (channel: BriefChannel) => save.mutate({ enabled: data.enabled, channel });

  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-line bg-paper p-4 shadow-[var(--shadow-card)]">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-600">
            <Sunrise className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-ink">{t("title")}</h2>
            <p className="mt-0.5 text-xs text-muted">{t("body")}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={data.enabled}
            aria-label={t("title")}
            disabled={save.isPending}
            onClick={() => save.mutate({ enabled: !data.enabled, channel: data.channel })}
            className={cn(
              "relative mt-1 h-6 w-11 shrink-0 rounded-full transition",
              data.enabled ? "bg-brand" : "bg-line",
            )}
          >
            <span
              className={cn(
                "absolute top-0.5 h-5 w-5 rounded-full bg-paper shadow transition",
                data.enabled ? "left-[22px]" : "left-0.5",
              )}
            />
          </button>
        </div>

        <div className="mt-3 flex gap-1 rounded-xl bg-canvas p-1" role="radiogroup" aria-label={t("channel")}>
          {(["WHATSAPP", "EMAIL"] as const).map((channel) => (
            <button
              key={channel}
              type="button"
              role="radio"
              aria-checked={data.channel === channel}
              disabled={save.isPending || (channel === "WHATSAPP" && !data.phone)}
              onClick={() => choose(channel)}
              className={cn(
                "flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition disabled:opacity-40",
                data.channel === channel ? "bg-paper text-ink shadow-sm" : "text-muted",
              )}
            >
              {channel === "WHATSAPP" ? "WhatsApp" : t("email")}
            </button>
          ))}
        </div>
        {data.channel === "WHATSAPP" ? (
          <p className="mt-2 text-[11px] leading-snug text-muted">{t("whatsappNote")}</p>
        ) : null}
        {!data.phone ? (
          <p className="mt-2 text-[11px] text-muted">
            {t("addPhone")}{" "}
            <Link href="/account" className="font-semibold text-brand hover:underline">
              {t("account")}
            </Link>
          </p>
        ) : null}

        <details className="mt-3 rounded-xl bg-canvas px-3 py-2">
          <summary className="cursor-pointer text-xs font-semibold text-ink">{t("preview")}</summary>
          <div className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink">{data.preview}</div>
        </details>
        <Button
          variant="secondary"
          size="sm"
          className="mt-3 w-full"
          onClick={() => sendNow.mutate()}
          disabled={sendNow.isPending || (!data.emailReady && !data.whatsappReady)}
        >
          <Send className="h-4 w-4" aria-hidden="true" />
          {t("sendNow")}
        </Button>
      </section>

      <section className="rounded-2xl border border-line bg-paper p-4 shadow-[var(--shadow-card)]">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
            <MessageCircle className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="font-semibold text-ink">{t("whatsappTitle")}</h2>
            <p className="mt-0.5 text-xs text-muted">
              {data.whatsappReady ? t("whatsappReady") : t("whatsappNotReady")}
            </p>
            {data.whatsappReady ? (
              <p className="mt-2 rounded-lg bg-canvas px-2.5 py-1.5 text-xs italic text-ink">{t("example")}</p>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}
