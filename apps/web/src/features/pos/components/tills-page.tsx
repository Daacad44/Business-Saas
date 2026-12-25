"use client";

import type { PosTerminalSummary } from "@daljir/types";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Card } from "@/components/ui/form";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { useBranches, useWarehouses } from "@/features/inventory/hooks";
import { formatDateTime } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useCreateTerminal, useDiscountPolicy, useSetDiscountPolicy, useTerminals, useUpdateTerminal } from "../hooks";
import { warehouseBranchId } from "../lib/locations";

function TillFormModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("pos.tills");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const branches = useBranches();
  const warehouses = useWarehouses();
  const create = useCreateTerminal();
  const [name, setName] = React.useState("");
  const [code, setCode] = React.useState("");
  const [branchId, setBranchId] = React.useState("");
  const [warehouseId, setWarehouseId] = React.useState("");
  const [error, setError] = React.useState<string>();
  const branch = branchId || branches.data?.[0]?.id || "";
  const options = (warehouses.data ?? []).filter((warehouse) => warehouseBranchId(warehouse) === branch);
  const warehouse = warehouseId || options[0]?.id || "";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || !code.trim() || !branch || !warehouse) {
      setError(t("required"));
      return;
    }
    try {
      await create.mutateAsync({ name: name.trim(), code: code.trim(), branchId: branch, warehouseId: warehouse });
      toast({ title: t("created"), variant: "success" });
      onClose();
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("add")}
      preventClose={create.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="till-form" disabled={create.isPending}>
            {tc("create")}
          </Button>
        </>
      }
    >
      <form id="till-form" className="space-y-4" onSubmit={submit}>
        <TextField label={t("name")} required value={name} onChange={(event) => setName(event.target.value)} />
        <TextField
          label={t("code")}
          description={t("codeHint")}
          required
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        <SelectField
          label={t("branch")}
          required
          value={branch}
          onChange={(event) => {
            setBranchId(event.target.value);
            setWarehouseId("");
          }}
        >
          {(branches.data ?? []).map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t("warehouse")}
          required
          value={warehouse}
          error={error}
          onChange={(event) => setWarehouseId(event.target.value)}
        >
          {options.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </SelectField>
      </form>
    </Modal>
  );
}

function DiscountPolicyCard() {
  const t = useTranslations("pos.tills");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canSet = useHasPermission("settings.manage");
  const policy = useDiscountPolicy();
  const save = useSetDiscountPolicy();
  const [value, setValue] = React.useState<string | null>(null);
  const shown = value ?? policy.data?.maxDiscountPercent ?? "";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = shown.trim();
    const parsed = trimmed === "" ? null : Number(trimmed);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0 || parsed > 100)) {
      toast({ title: t("discountInvalid"), variant: "error" });
      return;
    }
    try {
      await save.mutateAsync(parsed);
      setValue(null);
      toast({ title: t("discountSaved"), variant: "success" });
    } catch (error) {
      toast({ title: userFacingError(error, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  return (
    <Card>
      <h2 className="font-display text-2xl">{t("discountTitle")}</h2>
      <p className="mt-1 text-sm text-muted">{t("discountDescription")}</p>
      <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={submit}>
        <TextField
          label={t("discountLabel")}
          inputMode="decimal"
          placeholder={t("noLimit")}
          value={shown}
          disabled={!canSet || policy.isLoading}
          onChange={(event) => setValue(event.target.value)}
          wrapperClassName="w-48"
        />
        {canSet ? (
          <Button type="submit" disabled={save.isPending}>
            {tc("save")}
          </Button>
        ) : null}
      </form>
    </Card>
  );
}

export function TillsPage() {
  const t = useTranslations("pos.tills");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canManage = useHasPermission("pos.manage");
  const terminals = useTerminals(true);
  const update = useUpdateTerminal();
  const [formOpen, setFormOpen] = React.useState(false);

  async function toggle(row: PosTerminalSummary) {
    try {
      await update.mutateAsync({ id: row.id, status: row.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE" });
      toast({ title: row.status === "ACTIVE" ? t("archived") : t("restored"), variant: "success" });
    } catch (error) {
      toast({ title: userFacingError(error, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<PosTerminalSummary>[] = [
    { id: "name", header: t("name"), accessor: (row) => row.name },
    { id: "code", header: t("code"), accessor: (row) => row.code },
    { id: "branch", header: t("branch"), accessor: (row) => row.branchName ?? "—" },
    { id: "warehouse", header: t("warehouse"), accessor: (row) => row.warehouseName ?? "—" },
    {
      id: "sync",
      header: t("lastSync"),
      accessor: (row) =>
        row.lastSyncAt ? (
          <div>
            <p>{formatDateTime(row.lastSyncAt)}</p>
            {row.lastSyncQueued ? (
              <Badge variant="warning">{t("waitingSales", { count: row.lastSyncQueued })}</Badge>
            ) : (
              <p className="text-xs text-muted">{t("nothingWaiting")}</p>
            )}
          </div>
        ) : (
          <span className="text-muted">{t("neverSynced")}</span>
        ),
    },
    {
      id: "status",
      header: t("status"),
      accessor: (row) => (
        <Badge variant={row.status === "ACTIVE" ? "success" : "neutral"}>
          {row.status === "ACTIVE" ? t("active") : t("archivedStatus")}
        </Badge>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted">{t("description")}</p>
        </div>
        {canManage ? <Button onClick={() => setFormOpen(true)}>{t("add")}</Button> : null}
      </div>
      <DataTable
        caption={t("title")}
        columns={columns}
        data={terminals.data ?? []}
        getRowId={(row) => row.id}
        isLoading={terminals.isLoading}
        error={terminals.isError ? userFacingError(terminals.error, tc("error"), tc("forbidden")) : undefined}
        onRetry={() => terminals.refetch()}
        emptyTitle={t("empty")}
        emptyDescription={t("emptyDescription")}
        rowActions={
          canManage
            ? (row) => (
                <Button size="sm" variant="ghost" disabled={update.isPending} onClick={() => toggle(row)}>
                  {row.status === "ACTIVE" ? t("archive") : t("restore")}
                </Button>
              )
            : undefined
        }
      />
      <DiscountPolicyCard />
      {formOpen ? <TillFormModal open onClose={() => setFormOpen(false)} /> : null}
    </div>
  );
}
