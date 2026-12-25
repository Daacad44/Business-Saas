"use client";

import type { PaymentRequestSummary } from "@daljir/types";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useResolvePaymentRequest } from "../hooks";

/** Settles a request the provider gave no clear answer for, after checking with the provider. */
export function ResolveModal({ request, onClose }: { request: PaymentRequestSummary; onClose: () => void }) {
  const t = useTranslations("paymentRequests");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const resolve = useResolvePaymentRequest();
  const [outcome, setOutcome] = React.useState<"SUCCEEDED" | "FAILED">("SUCCEEDED");
  const [transactionId, setTransactionId] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<string>();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(undefined);
    if (outcome === "SUCCEEDED" && !transactionId.trim()) return setError(t("transactionRequired"));
    if (outcome === "FAILED" && reason.trim().length < 3) return setError(t("reasonRequired"));
    try {
      await resolve.mutateAsync({
        id: request.id,
        body:
          outcome === "SUCCEEDED"
            ? { outcome, providerTransactionId: transactionId.trim() }
            : { outcome, reason: reason.trim() },
      });
      toast({ title: t("resolved"), variant: "success" });
      onClose();
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("resolveTitle", { reference: request.reference })}
      preventClose={resolve.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={resolve.isPending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="resolve-form" disabled={resolve.isPending}>
            {t("resolve")}
          </Button>
        </>
      }
    >
      <form id="resolve-form" className="space-y-4" onSubmit={submit}>
        <p className="text-sm text-muted">
          {t("resolveHelp", { amount: formatMoney(request.amount), phone: request.payerPhone })}
        </p>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("whatHappened")}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" checked={outcome === "SUCCEEDED"} onChange={() => setOutcome("SUCCEEDED")} />
            {t("outcomePaid")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" checked={outcome === "FAILED"} onChange={() => setOutcome("FAILED")} />
            {t("outcomeNotPaid")}
          </label>
        </fieldset>
        {outcome === "SUCCEEDED" ? (
          <TextField
            label={t("providerTransactionId")}
            required
            value={transactionId}
            onChange={(e) => setTransactionId(e.target.value)}
          />
        ) : (
          <TextField label={t("reason")} required value={reason} onChange={(e) => setReason(e.target.value)} />
        )}
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
