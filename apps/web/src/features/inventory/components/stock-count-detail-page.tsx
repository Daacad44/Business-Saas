"use client";

import type { StockCountLine } from "@daljir/types";
import Link from "next/link";
import * as React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Input, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { formatDate, formatDateTime } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import type { CountEntry } from "@/features/inventory/control-api";
import {
  useCancelStockCount,
  usePostStockCount,
  useRecordStockCount,
  useStockCount,
} from "@/features/inventory/control-hooks";
import { countStatusVariant } from "./stock-counts-page";

type Draft = { quantity: string; serials: string };

function draftFor(line: StockCountLine): Draft {
  return { quantity: line.countedQuantity ?? "", serials: line.countedSerials.join("\n") };
}

function parseSerials(text: string) {
  return [
    ...new Set(
      text
        .split(/[\n,]/)
        .map((serial) => serial.trim())
        .filter(Boolean),
    ),
  ];
}

export function StockCountDetailPage({ id }: { id: string }) {
  const t = useTranslations("stockCounts");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canCount = useHasPermission("inventory.adjust");
  const count = useStockCount(id);
  const record = useRecordStockCount();
  const post = usePostStockCount();
  const cancel = useCancelStockCount();
  // Only what the user typed and has not saved; everything else comes from the server copy.
  const [edits, setEdits] = React.useState<Record<string, Draft>>({});
  const [confirm, setConfirm] = React.useState<"post" | "cancel" | null>(null);
  const drafts: Record<string, Draft> = Object.fromEntries(
    (count.data?.items ?? []).map((line) => [line.id, edits[line.id] ?? draftFor(line)]),
  );

  const editable = canCount && count.data?.status === "DRAFT";
  const pending = record.isPending || post.isPending || cancel.isPending;

  function changedEntries(): CountEntry[] {
    if (!count.data) return [];
    return count.data.items.flatMap((line): CountEntry[] => {
      const draft = drafts[line.id];
      if (!draft) return [];
      const original = draftFor(line);
      if (line.product.trackingMethod === "SERIAL") {
        return draft.serials === original.serials ? [] : [{ id: line.id, countedSerials: parseSerials(draft.serials) }];
      }
      if (draft.quantity === original.quantity) return [];
      return [{ id: line.id, countedQuantity: draft.quantity === "" ? null : Number(draft.quantity) }];
    });
  }

  async function save(quiet = false) {
    const entries = changedEntries();
    if (entries.length === 0) return true;
    if (
      entries.some(
        (entry) =>
          entry.countedQuantity !== undefined && entry.countedQuantity !== null && !(entry.countedQuantity >= 0),
      )
    ) {
      toast({ title: t("invalidQuantity"), variant: "error" });
      return false;
    }
    try {
      await record.mutateAsync({ id, items: entries });
      setEdits({});
      if (!quiet) toast({ title: t("saved"), variant: "success" });
      return true;
    } catch (error) {
      toast({ title: userFacingError(error, tc("error"), tc("forbidden")), variant: "error" });
      return false;
    }
  }

  async function confirmAction() {
    try {
      if (confirm === "post") {
        if (!(await save(true))) return;
        await post.mutateAsync(id);
        toast({ title: t("postedToast"), variant: "success" });
      } else if (confirm === "cancel") {
        await cancel.mutateAsync(id);
        toast({ title: t("cancelledToast"), variant: "success" });
      }
      setConfirm(null);
    } catch (error) {
      toast({ title: userFacingError(error, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const setDraft = (lineId: string, patch: Partial<Draft>) =>
    setEdits((current) => ({ ...current, [lineId]: { ...drafts[lineId]!, ...current[lineId], ...patch } }));

  const columns: DataTableColumn<StockCountLine>[] = [
    {
      id: "product",
      header: t("product"),
      accessor: (line) => (
        <div>
          <p className="font-medium">{line.product.name}</p>
          <p className="text-xs text-muted">
            {line.variant ? `${line.variant.name} · ` : ""}
            {line.variant?.sku ?? line.product.sku}
            {line.batch
              ? ` · ${t("batch")} ${line.batch.batchNumber}${line.batch.expiryDate ? ` (${formatDate(line.batch.expiryDate)})` : ""}`
              : ""}
          </p>
        </div>
      ),
    },
    { id: "expected", header: t("expected"), align: "end", accessor: (line) => line.expectedQuantity },
    {
      id: "counted",
      header: t("counted"),
      accessor: (line) => {
        const draft = drafts[line.id];
        if (!editable || !draft) return line.countedQuantity ?? "—";
        if (line.product.trackingMethod === "SERIAL") {
          return (
            <div>
              <Textarea
                aria-label={t("serialsFor", { name: line.product.name })}
                rows={3}
                className="min-w-56 font-mono text-xs"
                placeholder={t("serialsPlaceholder")}
                value={draft.serials}
                onChange={(e) => setDraft(line.id, { serials: e.target.value })}
              />
              <p className="mt-1 text-xs text-muted">
                {t("serialCount", { count: parseSerials(draft.serials).length })}
              </p>
            </div>
          );
        }
        return (
          <Input
            aria-label={t("countedFor", { name: line.product.name })}
            type="number"
            inputMode="decimal"
            min={0}
            step="0.001"
            className="w-28 text-right"
            value={draft.quantity}
            onChange={(e) => setDraft(line.id, { quantity: e.target.value })}
          />
        );
      },
    },
    {
      id: "variance",
      header: t("variance"),
      align: "end",
      accessor: (line) => {
        if (!line.variance) return "—";
        const value = Number(line.variance);
        return (
          <span className={value < 0 ? "text-red-700" : value > 0 ? "text-emerald-700" : ""}>{line.variance}</span>
        );
      },
    },
    ...(count.data?.status === "POSTED"
      ? [
          {
            id: "system",
            header: t("systemAtPosting"),
            align: "end" as const,
            accessor: (line: StockCountLine) => line.postedSystemQuantity ?? "—",
          },
        ]
      : []),
  ];

  const uncounted = count.data?.items.filter((line) => line.countedQuantity === null).length ?? 0;

  return (
    <div>
      <Link href="/inventory/stock-counts" className="text-sm text-brand hover:underline">
        {t("back")}
      </Link>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl">{count.data?.countNumber ?? t("title")}</h1>
          {count.data ? (
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
              <Badge variant={countStatusVariant(count.data.status)}>{t(`statusName.${count.data.status}`)}</Badge>
              {count.data.warehouse.name} · {t("opened")} {formatDateTime(count.data.createdAt)}
              {count.data.postedAt ? ` · ${t("posted")} ${formatDateTime(count.data.postedAt)}` : ""}
            </p>
          ) : null}
        </div>
        {editable ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={() => setConfirm("cancel")} disabled={pending}>
              {t("cancelCount")}
            </Button>
            <Button variant="secondary" onClick={() => save()} disabled={pending}>
              {t("save")}
            </Button>
            <Button onClick={() => setConfirm("post")} disabled={pending}>
              {t("post")}
            </Button>
          </div>
        ) : null}
      </div>
      {editable ? <p className="mt-4 max-w-3xl text-sm text-muted">{t("howTo")}</p> : null}
      {count.data?.notes ? <p className="mt-2 text-sm">{count.data.notes}</p> : null}

      <div className="mt-6">
        <DataTable
          caption={t("title")}
          columns={columns}
          data={count.data?.items ?? []}
          getRowId={(line) => line.id}
          isLoading={count.isLoading}
          error={count.isError ? userFacingError(count.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => count.refetch()}
          emptyTitle={t("noLines")}
        />
      </div>

      <ConfirmDialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        onConfirm={confirmAction}
        title={confirm === "post" ? t("postTitle") : t("cancelTitle")}
        description={
          confirm === "post"
            ? uncounted > 0 && changedEntries().length === 0
              ? t("postUncounted", { count: uncounted })
              : t("postBody")
            : t("cancelBody")
        }
        destructive={confirm === "cancel"}
        pending={pending}
      />
    </div>
  );
}
