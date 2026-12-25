"use client";

import type { PurchaseRequestDetail } from "@daljir/types";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { ErrorState } from "@/components/ui/error-state";
import { DateField, SelectField, TextareaField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { useSuppliers } from "@/features/purchases/hooks";
import { formatDate, formatDateTime, formatMoney, formatQuantity } from "@/lib/format";
import { isPositiveDecimal, userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import type { RequestAction } from "../api";
import { useConvertPurchaseRequest, useMovePurchaseRequest, usePurchaseRequest } from "../hooks";
import { RequestStatusBadge } from "./request-status";

type Item = PurchaseRequestDetail["items"][number];

function ConvertModal({ request, onClose }: { request: PurchaseRequestDetail; onClose: () => void }) {
  const t = useTranslations("purchaseRequests");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const suppliers = useSuppliers({ page: 1, pageSize: 100, status: "ACTIVE" });
  const convert = useConvertPurchaseRequest();
  const [supplierId, setSupplierId] = React.useState("");
  const [expectedAt, setExpectedAt] = React.useState("");
  const [costs, setCosts] = React.useState<Record<string, string>>(() =>
    Object.fromEntries(request.items.map((item) => [item.id, item.estimatedUnitCost ?? ""])),
  );
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    if (!supplierId) return setError(t("supplierRequired"));
    if (Object.values(costs).some((cost) => cost && !isPositiveDecimal(cost))) return setError(t("costInvalid"));
    try {
      const result = await convert.mutateAsync({
        id: request.id,
        supplierId,
        expectedAt: expectedAt ? new Date(`${expectedAt}T00:00:00`).toISOString() : undefined,
        costs: Object.entries(costs)
          .filter(([, cost]) => cost)
          .map(([itemId, cost]) => ({ itemId, unitCost: Number(cost) })),
      });
      toast({ title: t("converted", { number: result.purchaseOrderNumber ?? "" }), variant: "success" });
      onClose();
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("convertTitle")}
      description={t("convertDescription")}
      preventClose={convert.isPending}
      className="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={convert.isPending}>
            {tc("cancel")}
          </Button>
          <Button onClick={submit} disabled={convert.isPending}>
            {t("convert")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <SelectField
          label={t("supplier")}
          required
          value={supplierId}
          onChange={(event) => setSupplierId(event.target.value)}
        >
          <option value="">{t("chooseSupplier")}</option>
          {(suppliers.data?.data ?? []).map((supplier) => (
            <option key={supplier.id} value={supplier.id}>
              {supplier.name}
            </option>
          ))}
        </SelectField>
        <DateField label={t("expectedAt")} value={expectedAt} onChange={(event) => setExpectedAt(event.target.value)} />
        <table className="w-full text-sm">
          <caption className="sr-only">{t("lines")}</caption>
          <thead>
            <tr className="text-left text-xs uppercase text-muted">
              <th scope="col" className="py-2">
                {t("product")}
              </th>
              <th scope="col" className="py-2 text-right">
                {t("quantity")}
              </th>
              <th scope="col" className="py-2">
                {t("unitCost")}
              </th>
            </tr>
          </thead>
          <tbody>
            {request.items.map((item) => (
              <tr key={item.id}>
                <td className="py-1">{item.productName}</td>
                <td className="py-1 text-right">{formatQuantity(item.quantity)}</td>
                <td className="py-1 pl-3">
                  <input
                    aria-label={t("unitCostFor", { name: item.productName })}
                    inputMode="decimal"
                    placeholder={t("costPricePlaceholder")}
                    value={costs[item.id] ?? ""}
                    onChange={(event) => setCosts((current) => ({ ...current, [item.id]: event.target.value }))}
                    className="h-9 w-28 rounded-lg border border-line bg-paper px-2"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

export function PurchaseRequestDetailPage({ id }: { id: string }) {
  const t = useTranslations("purchaseRequests");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canCreate = useHasPermission("purchases.create");
  const canApprove = useHasPermission("purchases.approve");
  const request = usePurchaseRequest(id);
  const move = useMovePurchaseRequest();
  const [deciding, setDeciding] = React.useState<RequestAction | null>(null);
  const [note, setNote] = React.useState("");
  const [converting, setConverting] = React.useState(false);

  if (request.isLoading) return <Skeleton className="h-96 w-full" />;
  if (request.isError || !request.data) {
    return (
      <ErrorState
        description={userFacingError(request.error, tc("error"), tc("forbidden"))}
        onRetry={() => request.refetch()}
      />
    );
  }
  const data = request.data;

  async function run(action: RequestAction) {
    try {
      await move.mutateAsync({ id: data.id, action, note: note.trim() || undefined });
      toast({ title: t(`done.${action}`), variant: "success" });
      setDeciding(null);
      setNote("");
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<Item>[] = [
    { id: "product", header: t("product"), accessor: (row) => row.productName },
    { id: "qty", header: t("quantity"), align: "end", accessor: (row) => formatQuantity(row.quantity) },
    {
      id: "estimate",
      header: t("estimatedCost"),
      align: "end",
      accessor: (row) => (row.estimatedUnitCost ? formatMoney(row.estimatedUnitCost) : "—"),
    },
  ];

  const actions: Array<{ action: RequestAction; show: boolean; variant: "primary" | "secondary" | "ghost" }> = [
    { action: "submit", show: canCreate && data.status === "DRAFT", variant: "primary" },
    { action: "approve", show: canApprove && data.status === "SUBMITTED", variant: "primary" },
    { action: "reject", show: canApprove && data.status === "SUBMITTED", variant: "secondary" },
    { action: "cancel", show: canCreate && ["DRAFT", "SUBMITTED", "APPROVED"].includes(data.status), variant: "ghost" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/purchase-requests" className="text-sm font-semibold text-brand">
            ← {t("title")}
          </Link>
          <h1 className="mt-2 font-display text-4xl">{data.requestNumber}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted">
            <RequestStatusBadge status={data.status} />
            <span>{t("byOn", { name: data.requestedByName ?? "—", date: formatDate(data.createdAt) })}</span>
            <span>{data.warehouseName}</span>
            {data.neededBy ? <span>{t("neededByDate", { date: formatDate(data.neededBy) })}</span> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {data.purchaseOrderId ? (
            <Link href={`/purchase-orders/${data.purchaseOrderId}`}>
              <Button variant="secondary">{t("viewOrder", { number: data.purchaseOrderNumber ?? "" })}</Button>
            </Link>
          ) : null}
          {canCreate && data.status === "APPROVED" ? (
            <Button onClick={() => setConverting(true)}>{t("convert")}</Button>
          ) : null}
          {actions
            .filter((row) => row.show)
            .map((row) => (
              <Button key={row.action} variant={row.variant} onClick={() => setDeciding(row.action)}>
                {t(`actions.${row.action}`)}
              </Button>
            ))}
        </div>
      </div>

      {data.notes ? <p className="text-sm">{data.notes}</p> : null}
      {data.decidedAt ? (
        <p className="rounded-2xl bg-canvas/70 p-3 text-sm">
          {t("decision", { name: data.decidedByName ?? "—", date: formatDateTime(data.decidedAt) })}
          {data.decisionNote ? ` — ${data.decisionNote}` : ""}
        </p>
      ) : null}

      <DataTable caption={t("lines")} columns={columns} data={data.items} getRowId={(row) => row.id} />
      {data.estimatedTotal ? (
        <p className="text-right text-sm">
          {t("estimate")}: <span className="font-semibold">{formatMoney(data.estimatedTotal)}</span>
        </p>
      ) : null}

      <Modal
        open={Boolean(deciding)}
        onClose={() => setDeciding(null)}
        title={deciding ? t(`actions.${deciding}`) : ""}
        description={deciding ? t(`explain.${deciding}`) : undefined}
        preventClose={move.isPending}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeciding(null)} disabled={move.isPending}>
              {tc("close")}
            </Button>
            <Button onClick={() => deciding && run(deciding)} disabled={move.isPending}>
              {deciding ? t(`actions.${deciding}`) : ""}
            </Button>
          </>
        }
      >
        <TextareaField label={t("note")} value={note} onChange={(event) => setNote(event.target.value)} />
      </Modal>
      {converting ? <ConvertModal request={data} onClose={() => setConverting(false)} /> : null}
    </div>
  );
}
