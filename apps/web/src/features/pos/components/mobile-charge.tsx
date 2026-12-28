"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import type { PaymentRequestSummary } from "@daljir/types";
import { CheckCircle2, Loader2, Smartphone, XCircle, AlertTriangle } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { cancelMobileCharge, createMobileCharge, getMobileCharge, type MOBILE_WALLETS } from "../api";
import type { TenderCharge, TenderDraft } from "../lib/tenders";

const WAITING = ["PENDING", "PROCESSING"];

function toCharge(row: PaymentRequestSummary): TenderCharge {
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    transactionId: row.providerTransactionId,
    error: row.lastError,
  };
}

/**
 * Under a mobile-wallet tender: the customer's number and "Send to phone". The customer
 * approves with their PIN; the till watches the answer and the tender is locked once paid.
 */
export function MobileCharge({
  tender,
  amount,
  sessionId,
  customerId,
  online,
  disabled,
  onChange,
}: {
  tender: TenderDraft;
  /** What to ask for: the tender's amount, or the total when it is the only tender. */
  amount: string;
  sessionId: string;
  customerId?: string;
  online: boolean;
  disabled?: boolean;
  onChange: (patch: Partial<TenderDraft>) => void;
}) {
  const t = useTranslations("pos.mobile");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const charge = tender.charge;
  const waiting = Boolean(charge && WAITING.includes(charge.status));

  const poll = useQuery({
    queryKey: ["pos", "mobile-charge", charge?.id],
    queryFn: () => getMobileCharge(charge!.id),
    enabled: waiting,
    refetchInterval: waiting ? 1500 : false,
  });
  const latest = poll.data;
  React.useEffect(() => {
    if (!latest || !charge || latest.id !== charge.id || latest.status === charge.status) return;
    const next = toCharge(latest);
    onChange({
      charge: next,
      ...(next.status === "SUCCEEDED" ? { reference: next.transactionId ?? next.reference } : {}),
    });
  }, [latest, charge, onChange]);

  const send = useMutation({
    mutationFn: () =>
      createMobileCharge({
        sessionId,
        amount: Number(amount),
        method: tender.method as (typeof MOBILE_WALLETS)[number],
        payerPhone: tender.phone ?? "",
        customerId,
      }),
    onSuccess: (row) => onChange({ amount: row.amount, charge: toCharge(row) }),
    onError: (error) => toast({ variant: "error", title: userFacingError(error, tc("error"), tc("forbidden")) }),
  });
  const cancel = useMutation({
    mutationFn: () => cancelMobileCharge(charge!.id),
    onSuccess: (row) => onChange({ charge: toCharge(row) }),
    onError: (error) => toast({ variant: "error", title: userFacingError(error, tc("error"), tc("forbidden")) }),
  });

  if (charge?.status === "SUCCEEDED") {
    return (
      <div className="mt-2 flex items-start gap-2 rounded-lg bg-emerald-50 p-2 text-xs text-emerald-800" role="status">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-semibold">{t("paid", { amount: formatMoney(tender.amount) })}</p>
          <p className="tabular-nums">{charge.transactionId ?? charge.reference}</p>
        </div>
      </div>
    );
  }
  if (waiting) {
    return (
      <div className="mt-2 flex items-center gap-2 rounded-lg bg-blue-50 p-2 text-xs text-blue-800" role="status">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
        <p className="flex-1">{t("waiting", { phone: tender.phone ?? "" })}</p>
        {charge?.status === "PENDING" ? (
          <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            {t("cancel")}
          </Button>
        ) : null}
      </div>
    );
  }
  if (charge?.status === "UNKNOWN") {
    return (
      <div className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800" role="alert">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-semibold">{t("unknown")}</p>
          <Link href="/payment-requests" className="underline">
            {t("unknownHelp", { reference: charge.reference })}
          </Link>
        </div>
      </div>
    );
  }

  const ready = Number(amount) > 0 && (tender.phone ?? "").replace(/\D/g, "").length >= 7;
  return (
    <div className="mt-2 space-y-1.5">
      {charge && (charge.status === "FAILED" || charge.status === "CANCELLED") ? (
        <p className="flex items-center gap-1.5 text-xs text-red-700" role="alert">
          <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {charge.status === "CANCELLED" ? t("cancelled") : t("declined", { reason: charge.error ?? "" })}
        </p>
      ) : null}
      <div className="flex gap-2">
        <input
          aria-label={t("phone")}
          inputMode="tel"
          autoComplete="off"
          placeholder={t("phonePlaceholder")}
          value={tender.phone ?? ""}
          disabled={disabled || send.isPending}
          onChange={(event) => onChange({ phone: event.target.value })}
          className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-paper px-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-brand"
        />
        <Button
          type="button"
          size="sm"
          disabled={disabled || !online || !ready || send.isPending}
          onClick={() => send.mutate()}
        >
          <Smartphone className="h-4 w-4" aria-hidden="true" /> {t("send")}
        </Button>
      </div>
      <p className="text-[11px] text-muted">{online ? t("hint") : t("offline")}</p>
    </div>
  );
}
