"use client";

import type { SalesOrderDetail } from "@daljir/types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { ErrorState } from "@/components/ui/error-state";
import { Card } from "@/components/ui/form";
import { DateField, TextareaField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import type { Tender } from "@/features/pos/api";
import { newTender, TenderPanel } from "@/features/pos/components/tender-panel";
import { decimalStringToJsonNumber } from "@/features/pos/lib/decimal-math";
import { previewTenders, type TenderDraft } from "@/features/pos/lib/tenders";
import { formatDate, formatMoney, formatQuantity } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useCancelSalesOrder, useConfirmSalesOrder, useFulfilSalesOrder, useSalesOrder } from "../hooks";
import { isQuoteExpired, OrderStatusBadge } from "./status-badge";

type Line = SalesOrderDetail["items"][number];

function inDays(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function FulfilModal({ order, onClose }: { order: SalesOrderDetail; onClose: () => void }) {
  const t = useTranslations("salesOrders");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const router = useRouter();
  const fulfil = useFulfilSalesOrder();
  const [tenders, setTenders] = React.useState<TenderDraft[]>(() => [newTender("CASH", order.totalAmount)]);
  const [dueDate, setDueDate] = React.useState(inDays(30));
  const [error, setError] = React.useState<string | null>(null);
  const preview = previewTenders(order.totalAmount, tenders);
  const onAccount = Number(preview.remainder) > 0;

  async function submit() {
    if (!preview.valid) return setError(t("tenderInvalid"));
    if (onAccount && !order.customerId) return setError(t("customerNeeded"));
    try {
      const result = await fulfil.mutateAsync({
        id: order.id,
        tenders: tenders
          .filter((tender) => Number(tender.amount) > 0)
          .map((tender) => ({
            method: tender.method as Tender["method"],
            amount: decimalStringToJsonNumber(tender.amount),
            reference: tender.reference.trim() || undefined,
          })),
        dueDate: onAccount ? new Date(`${dueDate}T00:00:00`).toISOString() : undefined,
      });
      toast({ title: t("fulfilled"), variant: "success" });
      router.push(`/sales/${result.saleId}`);
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("fulfilTitle")}
      description={t("fulfilDescription", { total: formatMoney(order.totalAmount) })}
      preventClose={fulfil.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={fulfil.isPending}>
            {tc("cancel")}
          </Button>
          <Button onClick={submit} disabled={fulfil.isPending}>
            {t("fulfil")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <TenderPanel
          tenders={tenders}
          onChange={setTenders}
          total={order.totalAmount}
          preview={preview}
          disabled={fulfil.isPending}
        />
        {onAccount ? (
          <DateField
            label={t("dueDate")}
            required
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

export function SalesOrderDetailPage({ id }: { id: string }) {
  const t = useTranslations("salesOrders");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canSell = useHasPermission("sales.create");
  const canUpdate = useHasPermission("sales.update");
  const order = useSalesOrder(id);
  const confirm = useConfirmSalesOrder();
  const cancel = useCancelSalesOrder();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [fulfilOpen, setFulfilOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");

  if (order.isLoading) return <Skeleton className="h-96 w-full" />;
  if (order.isError || !order.data) {
    return (
      <ErrorState
        description={userFacingError(order.error, tc("error"), tc("forbidden"))}
        onRetry={() => order.refetch()}
      />
    );
  }
  const data = order.data;
  const expired = isQuoteExpired(data);
  const open = data.status === "QUOTATION" || data.status === "CONFIRMED";

  async function doConfirm() {
    try {
      await confirm.mutateAsync(data.id);
      toast({ title: t("confirmed"), variant: "success" });
      setConfirmOpen(false);
    } catch (err) {
      setConfirmOpen(false);
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  async function doCancel() {
    if (!reason.trim()) return;
    try {
      await cancel.mutateAsync({ id: data.id, reason: reason.trim() });
      toast({ title: t("cancelled"), variant: "success" });
      setCancelOpen(false);
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<Line>[] = [
    { id: "item", header: t("item"), accessor: (row) => row.productName ?? "—" },
    { id: "qty", header: t("quantity"), align: "end", accessor: (row) => formatQuantity(row.quantity) },
    { id: "price", header: t("price"), align: "end", accessor: (row) => formatMoney(row.unitPrice) },
    { id: "discount", header: t("discount"), align: "end", accessor: (row) => formatMoney(row.discountAmount) },
    { id: "total", header: t("total"), align: "end", accessor: (row) => formatMoney(row.totalAmount) },
    { id: "reserved", header: t("reserved"), accessor: (row) => (row.reservationId ? t("yes") : "—") },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/sales-orders" className="text-sm font-semibold text-brand">
            ← {t("title")}
          </Link>
          <h1 className="mt-2 font-display text-4xl">{data.orderNumber}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted">
            <OrderStatusBadge status={data.status} expired={expired} />
            <span>{data.customerName ?? t("walkIn")}</span>
            {data.validUntil ? <span>{t("validUntilDate", { date: formatDate(data.validUntil) })}</span> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {data.saleId ? (
            <Link href={`/sales/${data.saleId}`}>
              <Button variant="secondary">{t("viewSale")}</Button>
            </Link>
          ) : null}
          {canSell && data.status === "QUOTATION" && !expired ? (
            <Button variant="secondary" onClick={() => setConfirmOpen(true)}>
              {t("confirm")}
            </Button>
          ) : null}
          {canSell && open && !expired ? <Button onClick={() => setFulfilOpen(true)}>{t("fulfil")}</Button> : null}
          {canUpdate && open ? (
            <Button variant="ghost" onClick={() => setCancelOpen(true)}>
              {t("cancel")}
            </Button>
          ) : null}
        </div>
      </div>

      <DataTable caption={t("lines")} columns={columns} data={data.items} getRowId={(row) => row.id} />

      <Card className="ml-auto max-w-sm">
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between">
            <dt>{t("subtotal")}</dt>
            <dd>{formatMoney(data.subtotal)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>{t("discount")}</dt>
            <dd>{formatMoney(data.discountAmount)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>{t("tax")}</dt>
            <dd>{formatMoney(data.taxAmount)}</dd>
          </div>
          <div className="flex justify-between font-display text-2xl">
            <dt>{t("total")}</dt>
            <dd>{formatMoney(data.totalAmount)}</dd>
          </div>
        </dl>
        {data.notes ? <p className="mt-3 text-sm text-muted">{data.notes}</p> : null}
        {data.cancelReason ? <p className="mt-3 text-sm text-red-700">{data.cancelReason}</p> : null}
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={doConfirm}
        pending={confirm.isPending}
        title={t("confirmTitle")}
        description={t("confirmDescription")}
        confirmLabel={t("confirm")}
      />
      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={t("cancelTitle")}
        preventClose={cancel.isPending}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelOpen(false)} disabled={cancel.isPending}>
              {tc("close")}
            </Button>
            <Button onClick={doCancel} disabled={cancel.isPending || !reason.trim()}>
              {t("cancel")}
            </Button>
          </>
        }
      >
        <TextareaField
          label={t("cancelReason")}
          required
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </Modal>
      {fulfilOpen ? <FulfilModal order={data} onClose={() => setFulfilOpen(false)} /> : null}
    </div>
  );
}
