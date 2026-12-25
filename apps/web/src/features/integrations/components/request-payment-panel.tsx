"use client";

import { Smartphone } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useCreatePaymentRequest, usePaymentRequests } from "../hooks";
import { PaymentRequestsTable } from "./payment-requests-table";

const METHODS = ["EVC_PLUS", "ZAAD", "SAHAL", "MOBILE_MONEY"] as const;

/** On a debt: ask the customer to pay from their mobile wallet, and follow the requests. */
export function RequestPaymentPanel({
  debtId,
  outstandingAmount,
  customerPhone,
  open: canAsk,
}: {
  debtId: string;
  outstandingAmount: string;
  customerPhone: string | null;
  open: boolean;
}) {
  const t = useTranslations("paymentRequests");
  const tm = useTranslations("debts.method");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canCollect = useHasPermission("debts.collect");
  const canRead = useHasPermission("debts.read");
  const requests = usePaymentRequests({ page: 1, pageSize: 10, debtId }, canRead);
  const create = useCreatePaymentRequest();
  const [modal, setModal] = React.useState(false);
  const [method, setMethod] = React.useState<(typeof METHODS)[number]>("EVC_PLUS");
  const [phone, setPhone] = React.useState(customerPhone ?? "");
  const [amount, setAmount] = React.useState(outstandingAmount);
  const [error, setError] = React.useState<string>();

  const rows = requests.data?.data ?? [];
  const waiting = rows.some((row) => ["PENDING", "PROCESSING", "UNKNOWN"].includes(row.status));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(undefined);
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) return setError(t("amountInvalid"));
    try {
      await create.mutateAsync({
        debtId,
        method,
        payerPhone: phone,
        ...(amount !== outstandingAmount ? { amount: Math.round(value * 100) / 100 } : {}),
      });
      toast({ title: t("sentToPhone"), variant: "success" });
      setModal(false);
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  if (!canRead) return null;
  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl">{t("onDebtTitle")}</h2>
          <p className="text-sm text-muted">{t("onDebtHelp")}</p>
        </div>
        {canCollect && canAsk ? (
          <Button variant="secondary" onClick={() => setModal(true)} disabled={waiting}>
            <Smartphone className="h-4 w-4" aria-hidden="true" />
            {t("ask")}
          </Button>
        ) : null}
      </div>
      {waiting ? <p className="mt-2 text-sm text-brand">{t("waitingNote")}</p> : null}
      <div className="mt-3">
        <PaymentRequestsTable
          rows={rows}
          isLoading={requests.isLoading}
          error={requests.isError ? userFacingError(requests.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => requests.refetch()}
          showDebt={false}
        />
      </div>
      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title={t("ask")}
        preventClose={create.isPending}
        footer={
          <>
            <Button variant="secondary" onClick={() => setModal(false)} disabled={create.isPending}>
              {tc("cancel")}
            </Button>
            <Button type="submit" form="payment-request-form" disabled={create.isPending}>
              {t("send")}
            </Button>
          </>
        }
      >
        <form id="payment-request-form" className="space-y-4" onSubmit={submit}>
          <p className="text-sm text-muted">{t("askHelp", { amount: formatMoney(outstandingAmount) })}</p>
          <SelectField label={t("method")} value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
            {METHODS.map((value) => (
              <option key={value} value={value}>
                {tm(value)}
              </option>
            ))}
          </SelectField>
          <TextField
            label={t("phone")}
            type="tel"
            required
            value={phone}
            placeholder="061 234 5678"
            onChange={(e) => setPhone(e.target.value)}
          />
          <TextField
            label={t("amount")}
            type="number"
            min="0.01"
            step="0.01"
            max={outstandingAmount}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          {error ? (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          ) : null}
        </form>
      </Modal>
    </section>
  );
}
