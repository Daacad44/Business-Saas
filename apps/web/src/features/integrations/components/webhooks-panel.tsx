"use client";

import type { WebhookDeliverySummary, WebhookEndpointSummary } from "@daljir/types";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { useToast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import {
  useCreateEndpoint,
  useDeleteEndpoint,
  useDeliveries,
  useEndpoints,
  useRedeliver,
  useRotateSecret,
  useTestEndpoint,
  useUpdateEndpoint,
} from "../hooks";
import { SecretReveal } from "./secret-reveal";

export const WEBHOOK_EVENTS = [
  "sale.completed",
  "sale.returned",
  "payment.received",
  "payment_request.succeeded",
  "payment_request.failed",
  "customer.created",
] as const;

const eventKey = (event: string) => event.replace(".", "_");

function EndpointModal({
  endpoint,
  onClose,
  onCreated,
}: {
  endpoint: WebhookEndpointSummary | null;
  onClose: () => void;
  onCreated: (secret: string) => void;
}) {
  const t = useTranslations("integrations");
  const tc = useTranslations("common");
  const create = useCreateEndpoint();
  const update = useUpdateEndpoint();
  const [url, setUrl] = React.useState(endpoint?.url ?? "https://");
  const [description, setDescription] = React.useState(endpoint?.description ?? "");
  const [events, setEvents] = React.useState<string[]>(endpoint?.events ?? ["sale.completed", "payment.received"]);
  const [error, setError] = React.useState<string>();
  const pending = create.isPending || update.isPending;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(undefined);
    if (events.length === 0) return setError(t("chooseEvents"));
    try {
      if (endpoint) {
        await update.mutateAsync({ id: endpoint.id, url, description: description || null, events });
        onClose();
      } else {
        const created = await create.mutateAsync({ url, description: description || undefined, events });
        onCreated(created.secret ?? "");
      }
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={endpoint ? t("editWebhook") : t("addWebhook")}
      preventClose={pending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="webhook-form" disabled={pending}>
            {endpoint ? tc("save") : t("addWebhook")}
          </Button>
        </>
      }
    >
      <form id="webhook-form" className="space-y-4" onSubmit={submit}>
        <TextField label={t("url")} type="url" required value={url} onChange={(e) => setUrl(e.target.value)} />
        <TextField label={t("descriptionLabel")} value={description} onChange={(e) => setDescription(e.target.value)} />
        <fieldset>
          <legend className="text-sm font-medium">{t("events")}</legend>
          <div className="mt-2 space-y-2">
            {WEBHOOK_EVENTS.map((value) => (
              <label key={value} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={events.includes(value)}
                  onChange={(e) =>
                    setEvents((current) =>
                      e.target.checked ? [...current, value] : current.filter((v) => v !== value),
                    )
                  }
                />
                <span>
                  <code>{value}</code>
                  <span className="block text-xs text-muted">{t(`event.${eventKey(value)}`)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

function DeliveryStatus({ row }: { row: WebhookDeliverySummary }) {
  const t = useTranslations("integrations");
  const variant =
    row.status === "SUCCEEDED"
      ? "success"
      : row.status === "PENDING"
        ? "info"
        : row.status === "FAILED"
          ? "warning"
          : "danger";
  return <Badge variant={variant}>{t(`deliveryStatus.${row.status}`)}</Badge>;
}

export function WebhooksPanel() {
  const t = useTranslations("integrations");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const endpoints = useEndpoints();
  const update = useUpdateEndpoint();
  const remove = useDeleteEndpoint();
  const rotate = useRotateSecret();
  const test = useTestEndpoint();
  const redeliver = useRedeliver();
  const [editing, setEditing] = React.useState<WebhookEndpointSummary | null | undefined>(undefined);
  const [secret, setSecret] = React.useState<string | null>(null);
  const [removing, setRemoving] = React.useState<WebhookEndpointSummary | null>(null);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);
  const [status, setStatus] = React.useState("");
  const deliveries = useDeliveries({ page, pageSize, status: status || undefined });

  const fail = (err: unknown) => toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });

  const endpointColumns: DataTableColumn<WebhookEndpointSummary>[] = [
    {
      id: "url",
      header: t("url"),
      accessor: (row) => (
        <div>
          <p className="break-all font-medium">{row.url}</p>
          {row.description ? <p className="text-xs text-muted">{row.description}</p> : null}
        </div>
      ),
    },
    { id: "events", header: t("events"), accessor: (row) => <span className="text-xs">{row.events.join(", ")}</span> },
    {
      id: "status",
      header: t("statusLabel"),
      accessor: (row) => (
        <div>
          <Badge variant={row.status === "ACTIVE" ? "success" : "neutral"}>
            {row.status === "ACTIVE" ? t("active") : t("disabled")}
          </Badge>
          {row.disabledReason ? <p className="mt-1 text-xs text-muted">{row.disabledReason}</p> : null}
          {row.failureCount > 0 ? (
            <p className="mt-1 text-xs text-amber-700">{t("failuresInRow", { count: row.failureCount })}</p>
          ) : null}
        </div>
      ),
    },
  ];

  const deliveryColumns: DataTableColumn<WebhookDeliverySummary>[] = [
    { id: "when", header: t("when"), accessor: (row) => formatDateTime(row.createdAt) },
    { id: "event", header: t("event.label"), accessor: (row) => <code className="text-xs">{row.eventType}</code> },
    {
      id: "endpoint",
      header: t("url"),
      accessor: (row) => <span className="break-all text-xs">{row.endpointUrl}</span>,
    },
    { id: "status", header: t("statusLabel"), accessor: (row) => <DeliveryStatus row={row} /> },
    {
      id: "result",
      header: t("result"),
      accessor: (row) => (
        <span className="text-xs">
          {row.responseStatus ? `HTTP ${row.responseStatus}` : (row.lastError ?? "—")}
          {row.durationMs !== null ? ` · ${row.durationMs} ms` : ""}
          {row.status === "FAILED" ? ` · ${t("nextTry", { time: formatDateTime(row.nextAttemptAt) })}` : ""}
        </span>
      ),
    },
    { id: "attempts", header: t("attempts"), align: "end", accessor: (row) => row.attempts },
  ];

  return (
    <div className="space-y-8">
      <section>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl">{t("webhooksTitle")}</h2>
            <p className="max-w-2xl text-sm text-muted">{t("webhooksHelp")}</p>
          </div>
          <Button onClick={() => setEditing(null)}>{t("addWebhook")}</Button>
        </div>
        <div className="mt-4">
          <DataTable
            caption={t("webhooksTitle")}
            columns={endpointColumns}
            data={endpoints.data ?? []}
            getRowId={(row) => row.id}
            isLoading={endpoints.isLoading}
            error={endpoints.isError ? userFacingError(endpoints.error, tc("error"), tc("forbidden")) : undefined}
            onRetry={() => endpoints.refetch()}
            emptyTitle={t("noWebhooks")}
            rowActions={(row) => (
              <div className="flex flex-wrap justify-end gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    test.mutateAsync(row.id).then(() => toast({ title: t("testQueued"), variant: "success" }), fail)
                  }
                >
                  {t("test")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(row)}>
                  {tc("edit")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    update
                      .mutateAsync({ id: row.id, status: row.status === "ACTIVE" ? "DISABLED" : "ACTIVE" })
                      .catch(fail)
                  }
                >
                  {row.status === "ACTIVE" ? t("disable") : t("enable")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => rotate.mutateAsync(row.id).then((result) => setSecret(result.secret ?? null), fail)}
                >
                  {t("rotate")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setRemoving(row)}>
                  {tc("delete")}
                </Button>
              </div>
            )}
          />
        </div>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-brand">{t("verifyHow")}</summary>
          <p className="mt-2 text-muted">{t("verifyHelp")}</p>
          <pre className="mt-2 overflow-auto rounded-xl bg-canvas p-3 text-xs">{`const [t, v1] = header("Daljir-Signature").split(",");
const expected = hmacSha256Hex(secret, t.slice(2) + "." + rawBody);
valid = timingSafeEqual(expected, v1.slice(3)) && now - t.slice(2) < 300;`}</pre>
        </details>
      </section>

      <section>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="font-display text-2xl">{t("deliveriesTitle")}</h2>
          <SelectField
            label={t("statusLabel")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{t("all")}</option>
            {(["PENDING", "SUCCEEDED", "FAILED", "DEAD"] as const).map((value) => (
              <option key={value} value={value}>
                {t(`deliveryStatus.${value}`)}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="mt-4 space-y-4">
          <DataTable
            caption={t("deliveriesTitle")}
            columns={deliveryColumns}
            data={deliveries.data?.data ?? []}
            getRowId={(row) => row.id}
            isLoading={deliveries.isLoading}
            error={deliveries.isError ? userFacingError(deliveries.error, tc("error"), tc("forbidden")) : undefined}
            onRetry={() => deliveries.refetch()}
            emptyTitle={t("noDeliveries")}
            rowActions={(row) =>
              row.status === "FAILED" || row.status === "DEAD" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={redeliver.isPending}
                  onClick={() => redeliver.mutateAsync(row.id).catch(fail)}
                >
                  {t("redeliver")}
                </Button>
              ) : null
            }
          />
          <Pagination
            page={page}
            pageSize={pageSize}
            totalItems={deliveries.data?.meta.total ?? 0}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </div>
      </section>

      {editing !== undefined ? (
        <EndpointModal
          endpoint={editing}
          onClose={() => setEditing(undefined)}
          onCreated={(value) => {
            setEditing(undefined);
            setSecret(value);
          }}
        />
      ) : null}
      {secret ? <SecretReveal title={t("signingSecret")} value={secret} onClose={() => setSecret(null)} /> : null}
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          try {
            await remove.mutateAsync(removing.id);
            setRemoving(null);
          } catch (err) {
            fail(err);
          }
        }}
        pending={remove.isPending}
        destructive
        title={t("deleteWebhookTitle")}
        description={removing?.url ?? ""}
        confirmLabel={tc("delete")}
      />
    </div>
  );
}
