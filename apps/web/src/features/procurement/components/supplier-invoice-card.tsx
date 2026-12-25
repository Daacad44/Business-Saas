"use client";

import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/form";
import { DateField, TextareaField, TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { formatDate, formatMoney } from "@/lib/format";
import { isNonNegativeDecimal, userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useInvoiceForPurchase, useRecordSupplierInvoice } from "../hooks";
import { InvoiceStatusBadge } from "./request-status";

function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The supplier's bill for this goods receipt, or a way to record it. */
export function SupplierInvoiceCard({ purchaseId, receivedTotal }: { purchaseId: string; receivedTotal: string }) {
  const t = useTranslations("supplierInvoices");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canRecord = useHasPermission("purchases.create");
  const invoice = useInvoiceForPurchase(purchaseId);
  const record = useRecordSupplierInvoice();
  const [open, setOpen] = React.useState(false);
  const [number, setNumber] = React.useState("");
  const [invoiceDate, setInvoiceDate] = React.useState(today());
  const [dueDate, setDueDate] = React.useState("");
  const [billed, setBilled] = React.useState(receivedTotal);
  const [notes, setNotes] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!number.trim()) return setError(t("numberRequired"));
    if (!isNonNegativeDecimal(billed)) return setError(t("amountInvalid"));
    try {
      const saved = await record.mutateAsync({
        purchaseId,
        invoiceNumber: number.trim(),
        invoiceDate: new Date(`${invoiceDate}T00:00:00`).toISOString(),
        dueDate: dueDate ? new Date(`${dueDate}T00:00:00`).toISOString() : undefined,
        billedAmount: Number(billed),
        notes: notes.trim() || undefined,
      });
      toast({
        title: saved.status === "MATCHED" ? t("recordedMatched") : t("recordedVariance"),
        variant: saved.status === "MATCHED" ? "success" : "info",
      });
      setOpen(false);
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  if (invoice.isLoading) return null;
  const data = invoice.data;

  return (
    <Card className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl">{t("cardTitle")}</h2>
        {data ? <InvoiceStatusBadge status={data.status} /> : null}
      </div>
      {data ? (
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted">{t("number")}</dt>
            <dd>{data.invoiceNumber}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("invoiceDate")}</dt>
            <dd>{formatDate(data.invoiceDate)}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("dueDate")}</dt>
            <dd>{data.dueDate ? formatDate(data.dueDate) : "—"}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("billed")}</dt>
            <dd>{formatMoney(data.billedAmount)}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("received")}</dt>
            <dd>{formatMoney(data.receivedAmount)}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("ordered")}</dt>
            <dd>{data.orderedAmount ? formatMoney(data.orderedAmount) : "—"}</dd>
          </div>
        </dl>
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">{t("none")}</p>
          {canRecord ? <Button onClick={() => setOpen(true)}>{t("record")}</Button> : null}
        </div>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("record")}
        description={t("recordDescription", { total: formatMoney(receivedTotal) })}
        preventClose={record.isPending}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={record.isPending}>
              {tc("cancel")}
            </Button>
            <Button type="submit" form="supplier-invoice-form" disabled={record.isPending}>
              {tc("save")}
            </Button>
          </>
        }
      >
        <form id="supplier-invoice-form" className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
          <TextField label={t("number")} required value={number} onChange={(event) => setNumber(event.target.value)} />
          <TextField
            label={t("billed")}
            required
            inputMode="decimal"
            value={billed}
            onChange={(event) => setBilled(event.target.value)}
          />
          <DateField
            label={t("invoiceDate")}
            required
            value={invoiceDate}
            onChange={(event) => setInvoiceDate(event.target.value)}
          />
          <DateField label={t("dueDate")} value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
          <TextareaField
            label={t("notes")}
            wrapperClassName="sm:col-span-2"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
          {error ? (
            <p role="alert" className="text-sm text-red-700 sm:col-span-2">
              {error}
            </p>
          ) : null}
        </form>
      </Modal>
    </Card>
  );
}
