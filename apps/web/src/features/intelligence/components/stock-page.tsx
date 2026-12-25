"use client";

import type { ProductForecast, ReorderRecommendation } from "@daljir/types";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { useWarehouses } from "@/features/inventory/hooks";
import { formatMoney, formatQuantity } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useCreateReorderOrder, useForecast, useReorder } from "../hooks";
import { Sparkline } from "./sparkline";

const RISK_VARIANT = { OUT: "danger", HIGH: "warning", MEDIUM: "info", OK: "success" } as const;

function ReorderPanel({ warehouseId }: { warehouseId: string }) {
  const t = useTranslations("intelligence");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canBuy = useHasPermission("purchases.create");
  const [leadTime, setLeadTime] = React.useState("7");
  const [cover, setCover] = React.useState("14");
  const query = {
    warehouseId: warehouseId || undefined,
    leadTimeDays: Math.min(120, Math.max(1, Number(leadTime) || 7)),
    coverDays: Math.min(180, Math.max(1, Number(cover) || 14)),
  };
  const advice = useReorder(query);
  const create = useCreateReorderOrder();
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [confirming, setConfirming] = React.useState(false);

  const rows = advice.data ?? [];
  const key = (row: ReorderRecommendation) => `${row.productId}:${row.warehouseId}`;
  const chosen = rows.filter((row) => selected.has(key(row)) && row.suggestedQuantity > 0);
  // One order is for one supplier and one warehouse.
  const groups = new Set(chosen.map((row) => `${row.supplierId}:${row.warehouseId}`));
  const orderable = chosen.length > 0 && groups.size === 1 && Boolean(chosen[0]?.supplierId);
  const total = chosen.reduce((sum, row) => sum + row.suggestedQuantity * Number(row.unitCost), 0);

  async function createOrder() {
    const first = chosen[0];
    if (!first?.supplierId) return;
    try {
      const order = await create.mutateAsync({
        supplierId: first.supplierId,
        warehouseId: first.warehouseId,
        items: chosen.map((row) => ({
          productId: row.productId,
          quantity: row.suggestedQuantity,
          unitCost: Number(row.unitCost) > 0 ? Number(row.unitCost) : 0.01,
        })),
      });
      toast({ title: t("draftCreated", { number: order.orderNumber }), variant: "success" });
      setSelected(new Set());
      setConfirming(false);
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<ReorderRecommendation>[] = [
    ...(canBuy
      ? [
          {
            id: "pick",
            header: t("select"),
            accessor: (row: ReorderRecommendation) => (
              <input
                type="checkbox"
                aria-label={t("selectProduct", { name: row.name })}
                disabled={row.suggestedQuantity <= 0}
                checked={selected.has(key(row))}
                onChange={(e) =>
                  setSelected((current) => {
                    const next = new Set(current);
                    if (e.target.checked) next.add(key(row));
                    else next.delete(key(row));
                    return next;
                  })
                }
              />
            ),
          },
        ]
      : []),
    {
      id: "product",
      header: t("product"),
      accessor: (row) => (
        <div>
          <p className="font-medium">{row.name}</p>
          <p className="text-xs text-muted">
            {row.sku} · {row.warehouseName}
          </p>
        </div>
      ),
    },
    {
      id: "risk",
      header: t("risk"),
      accessor: (row) => <Badge variant={RISK_VARIANT[row.risk]}>{t(`riskLevel.${row.risk}`)}</Badge>,
    },
    { id: "available", header: t("available"), align: "end", accessor: (row) => formatQuantity(String(row.available)) },
    { id: "onOrder", header: t("onOrder"), align: "end", accessor: (row) => formatQuantity(String(row.onOrder)) },
    { id: "demand", header: t("perDay"), align: "end", accessor: (row) => row.dailyDemand.toFixed(2) },
    {
      id: "cover",
      header: t("daysOfCover"),
      align: "end",
      accessor: (row) => (row.daysOfCover === null ? "—" : row.daysOfCover.toFixed(1)),
    },
    {
      id: "suggested",
      header: t("suggested"),
      align: "end",
      accessor: (row) => <strong>{row.suggestedQuantity}</strong>,
    },
    {
      id: "supplier",
      header: t("supplier"),
      accessor: (row) => row.supplierName ?? <span className="text-muted">{t("noSupplier")}</span>,
    },
    { id: "confidence", header: t("confidence"), accessor: (row) => t(`confidenceLevel.${row.confidence}`) },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          label={t("leadTime")}
          type="number"
          min="1"
          max="120"
          value={leadTime}
          onChange={(e) => setLeadTime(e.target.value)}
        />
        <TextField
          label={t("coverDays")}
          type="number"
          min="1"
          max="180"
          value={cover}
          onChange={(e) => setCover(e.target.value)}
        />
        <p className="max-w-md text-xs text-muted">{t("reorderHelp")}</p>
      </div>
      {canBuy ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-paper px-4 py-3 text-sm">
          <span>
            {chosen.length
              ? t("selectedSummary", { count: chosen.length, total: formatMoney(total.toFixed(2)) })
              : t("selectHelp")}
          </span>
          {chosen.length > 0 && !orderable ? <span className="text-amber-700">{t("oneSupplier")}</span> : null}
          <Button
            className="ml-auto"
            size="sm"
            disabled={!orderable || create.isPending}
            onClick={() => setConfirming(true)}
          >
            {t("createDraftOrder")}
          </Button>
        </div>
      ) : null}
      <DataTable
        caption={t("reorderTitle")}
        columns={columns}
        data={rows}
        getRowId={key}
        isLoading={advice.isLoading}
        error={advice.isError ? userFacingError(advice.error, tc("error"), tc("forbidden")) : undefined}
        onRetry={() => advice.refetch()}
        emptyTitle={t("nothingToReorder")}
      />
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={createOrder}
        pending={create.isPending}
        title={t("confirmDraftTitle")}
        description={t("confirmDraft", {
          count: chosen.length,
          supplier: chosen[0]?.supplierName ?? "",
          total: formatMoney(total.toFixed(2)),
        })}
        confirmLabel={t("createDraftOrder")}
      />
      <p className="text-sm text-muted">
        {t("draftsLiveIn")}{" "}
        <Link href="/purchase-orders" className="text-brand underline">
          {t("purchaseOrders")}
        </Link>
      </p>
    </div>
  );
}

function ForecastPanel({ warehouseId }: { warehouseId: string }) {
  const t = useTranslations("intelligence");
  const tc = useTranslations("common");
  const [search, setSearch] = React.useState("");
  const [horizon, setHorizon] = React.useState(14);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const forecast = useForecast({
    horizon,
    search: search || undefined,
    warehouseId: warehouseId || undefined,
    page,
    pageSize,
  });
  const columns: DataTableColumn<ProductForecast>[] = [
    {
      id: "product",
      header: t("product"),
      accessor: (row) => (
        <div>
          <p className="font-medium">{row.name}</p>
          <p className="text-xs text-muted">{row.sku}</p>
        </div>
      ),
    },
    { id: "history", header: t("last8Weeks"), accessor: (row) => <Sparkline values={row.history} /> },
    { id: "daily", header: t("perDay"), align: "end", accessor: (row) => row.dailyAverage.toFixed(2) },
    {
      id: "total",
      header: t("nextDays", { days: horizon }),
      align: "end",
      accessor: (row) => <strong>{Math.round(row.total)}</strong>,
    },
    {
      id: "confidence",
      header: t("confidence"),
      accessor: (row) => (
        <span title={t("activeDays", { days: row.activeDays })}>{t(`confidenceLevel.${row.confidence}`)}</span>
      ),
    },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <SearchInput
          value={search}
          onValueChange={(value) => {
            setSearch(value);
            setPage(1);
          }}
          label={t("searchProducts")}
          placeholder={t("searchProducts")}
          className="w-full max-w-xs"
        />
        <SelectField label={t("horizon")} value={String(horizon)} onChange={(e) => setHorizon(Number(e.target.value))}>
          {[7, 14, 30].map((value) => (
            <option key={value} value={value}>
              {t("nextDays", { days: value })}
            </option>
          ))}
        </SelectField>
        <p className="max-w-md text-xs text-muted">{t("forecastHelp")}</p>
      </div>
      <DataTable
        caption={t("forecastTitle")}
        columns={columns}
        data={forecast.data?.data ?? []}
        getRowId={(row) => row.productId}
        isLoading={forecast.isLoading}
        error={forecast.isError ? userFacingError(forecast.error, tc("error"), tc("forbidden")) : undefined}
        onRetry={() => forecast.refetch()}
        emptyTitle={t("noHistory")}
      />
      <Pagination
        page={page}
        pageSize={pageSize}
        totalItems={forecast.data?.meta.total ?? 0}
        onPageChange={setPage}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPage(1);
        }}
      />
    </div>
  );
}

export function StockPage() {
  const t = useTranslations("intelligence");
  const warehouses = useWarehouses();
  const [tab, setTab] = React.useState("reorder");
  const [warehouseId, setWarehouseId] = React.useState("");
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl">{t("stockTitle")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">{t("stockDescription")}</p>
        </div>
        <SelectField label={t("warehouse")} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
          <option value="">{t("allWarehouses")}</option>
          {(warehouses.data ?? []).map((warehouse) => (
            <option key={warehouse.id} value={warehouse.id}>
              {warehouse.name}
            </option>
          ))}
        </SelectField>
      </div>
      <Tabs
        className="mt-6"
        label={t("stockTitle")}
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "reorder", label: t("reorderTitle") },
          { value: "forecast", label: t("forecastTitle") },
        ]}
      />
      <div className="mt-6">
        <TabPanel value="reorder" activeValue={tab}>
          {tab === "reorder" ? <ReorderPanel warehouseId={warehouseId} /> : null}
        </TabPanel>
        <TabPanel value="forecast" activeValue={tab}>
          {tab === "forecast" ? <ForecastPanel warehouseId={warehouseId} /> : null}
        </TabPanel>
      </div>
    </div>
  );
}
