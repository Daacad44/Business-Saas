"use client";

import type { StockCountListItem, StockCountStatus } from "@daljir/types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { SelectField, TextareaField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { formatDateTime } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useCreateStockCount, useStockCounts } from "@/features/inventory/control-hooks";
import { useCategories, useWarehouses } from "@/features/inventory/hooks";
import { useListState } from "@/features/inventory/lib/list-state";

const STATUSES: StockCountStatus[] = ["DRAFT", "POSTED", "CANCELLED"];

export function countStatusVariant(status: StockCountStatus) {
  return status === "POSTED" ? "success" : status === "DRAFT" ? "warning" : "neutral";
}

function NewCountModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("stockCounts");
  const tc = useTranslations("common");
  const router = useRouter();
  const warehouses = useWarehouses();
  const categories = useCategories();
  const createCount = useCreateStockCount();
  const [chosenWarehouseId, setWarehouseId] = React.useState("");
  const [categoryId, setCategoryId] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [error, setError] = React.useState<string>();
  // Until someone picks one, the default warehouse (warehouses may still be loading).
  const warehouseId =
    chosenWarehouseId || warehouses.data?.find((w) => w.isDefault)?.id || warehouses.data?.[0]?.id || "";

  async function start(event: React.FormEvent) {
    event.preventDefault();
    setError(undefined);
    try {
      const count = await createCount.mutateAsync({
        warehouseId,
        categoryId: categoryId || undefined,
        notes: notes.trim() || undefined,
      });
      onClose();
      router.push(`/inventory/stock-counts/${count.id}`);
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("newCount")}
      preventClose={createCount.isPending}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={createCount.isPending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="new-count-form" disabled={createCount.isPending || !warehouseId}>
            {t("start")}
          </Button>
        </>
      }
    >
      <form id="new-count-form" className="space-y-4" onSubmit={start}>
        <p className="text-sm text-muted">{t("newCountBody")}</p>
        <SelectField
          label={t("warehouse")}
          required
          value={warehouseId}
          onChange={(e) => setWarehouseId(e.target.value)}
        >
          {(warehouses.data ?? []).map((warehouse) => (
            <option key={warehouse.id} value={warehouse.id}>
              {warehouse.name}
            </option>
          ))}
        </SelectField>
        <SelectField label={t("category")} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">{t("allProducts")}</option>
          {(categories.data ?? []).map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </SelectField>
        <TextareaField label={t("notes")} value={notes} onChange={(e) => setNotes(e.target.value)} />
        {error ? <p className="text-sm text-red-700">{error}</p> : null}
      </form>
    </Modal>
  );
}

interface Filters {
  status: string;
  warehouseId: string;
  [key: string]: string;
}

export function StockCountsPage() {
  const t = useTranslations("stockCounts");
  const tc = useTranslations("common");
  const canCount = useHasPermission("inventory.adjust");
  const [open, setOpen] = React.useState(false);
  const { state, setPage, setPageSize, setFilter } = useListState<Filters>({ status: "", warehouseId: "" });
  const warehouses = useWarehouses();
  const counts = useStockCounts({
    page: state.page,
    pageSize: state.pageSize,
    status: state.filters.status || undefined,
    warehouseId: state.filters.warehouseId || undefined,
  });

  const columns: DataTableColumn<StockCountListItem>[] = [
    {
      id: "number",
      header: t("number"),
      accessor: (row) => (
        <Link className="font-semibold text-brand hover:underline" href={`/inventory/stock-counts/${row.id}`}>
          {row.countNumber}
        </Link>
      ),
    },
    { id: "warehouse", header: t("warehouse"), accessor: (row) => row.warehouse.name },
    {
      id: "status",
      header: t("status"),
      accessor: (row) => <Badge variant={countStatusVariant(row.status)}>{t(`statusName.${row.status}`)}</Badge>,
    },
    { id: "lines", header: t("lines"), align: "end", accessor: (row) => row.itemCount },
    { id: "created", header: t("opened"), accessor: (row) => formatDateTime(row.createdAt) },
    { id: "posted", header: t("posted"), accessor: (row) => (row.postedAt ? formatDateTime(row.postedAt) : "—") },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-4xl">{t("title")}</h1>
        {canCount ? <Button onClick={() => setOpen(true)}>{t("newCount")}</Button> : null}
      </div>
      <div className="mt-6 flex flex-wrap items-end gap-3">
        <SelectField
          label={t("warehouse")}
          wrapperClassName="w-48"
          value={state.filters.warehouseId}
          onChange={(e) => setFilter("warehouseId", e.target.value)}
        >
          <option value="">{t("allWarehouses")}</option>
          {(warehouses.data ?? []).map((warehouse) => (
            <option key={warehouse.id} value={warehouse.id}>
              {warehouse.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t("status")}
          wrapperClassName="w-48"
          value={state.filters.status}
          onChange={(e) => setFilter("status", e.target.value)}
        >
          <option value="">{t("allStatuses")}</option>
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`statusName.${status}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="mt-6">
        <DataTable
          caption={t("title")}
          columns={columns}
          data={counts.data?.data ?? []}
          getRowId={(row) => row.id}
          isLoading={counts.isLoading}
          error={counts.isError ? userFacingError(counts.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => counts.refetch()}
          emptyTitle={t("empty")}
          emptyDescription={canCount ? t("emptyDescription") : undefined}
        />
      </div>
      {counts.data ? (
        <Pagination
          className="mt-4"
          page={counts.data.meta.page}
          pageSize={counts.data.meta.pageSize}
          totalItems={counts.data.meta.total}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      ) : null}
      {open ? <NewCountModal open onClose={() => setOpen(false)} /> : null}
    </div>
  );
}
