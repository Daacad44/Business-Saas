"use client";

import type { LedgerAccountSummary, LedgerAccountType } from "@daljir/types";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { SelectField, TextareaField, TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useAccounts, useCreateAccount, useUpdateAccount } from "../hooks";
import { ACCOUNT_TYPES, PageHeader } from "./shared";

function AccountModal({ account, onClose }: { account: LedgerAccountSummary | null; onClose: () => void }) {
  const t = useTranslations("accounting");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const create = useCreateAccount();
  const update = useUpdateAccount();
  const [code, setCode] = React.useState(account?.code ?? "");
  const [name, setName] = React.useState(account?.name ?? "");
  const [type, setType] = React.useState<LedgerAccountType>(account?.type ?? "EXPENSE");
  const [description, setDescription] = React.useState(account?.description ?? "");
  const [error, setError] = React.useState<string>();
  const pending = create.isPending || update.isPending;
  const system = Boolean(account?.systemKey);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!code.trim() || !name.trim()) return setError(t("codeAndNameRequired"));
    try {
      if (account) {
        await update.mutateAsync({
          id: account.id,
          ...(system ? {} : { code: code.trim() }),
          name: name.trim(),
          description: description.trim() || null,
        });
      } else {
        await create.mutateAsync({
          code: code.trim(),
          name: name.trim(),
          type,
          description: description.trim() || undefined,
        });
      }
      toast({ title: account ? t("accountUpdated") : t("accountCreated"), variant: "success" });
      onClose();
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={account ? t("editAccount") : t("addAccount")}
      preventClose={pending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="account-form" disabled={pending}>
            {account ? tc("save") : tc("create")}
          </Button>
        </>
      }
    >
      <form id="account-form" className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t("code")}
            required
            value={code}
            disabled={system}
            inputMode="numeric"
            onChange={(event) => setCode(event.target.value)}
          />
          <SelectField
            label={t("type")}
            value={type}
            disabled={Boolean(account)}
            onChange={(event) => setType(event.target.value as LedgerAccountType)}
          >
            {ACCOUNT_TYPES.map((value) => (
              <option key={value} value={value}>
                {t(`accountType.${value}`)}
              </option>
            ))}
          </SelectField>
        </div>
        <TextField label={t("name")} required value={name} onChange={(event) => setName(event.target.value)} />
        <TextareaField
          label={t("descriptionLabel")}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

export function ChartOfAccountsPage() {
  const t = useTranslations("accounting");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canManage = useHasPermission("accounting.manage");
  const accounts = useAccounts();
  const update = useUpdateAccount();
  const [editing, setEditing] = React.useState<LedgerAccountSummary | null | undefined>(undefined);
  const [showArchived, setShowArchived] = React.useState(false);

  async function toggle(account: LedgerAccountSummary) {
    try {
      await update.mutateAsync({ id: account.id, status: account.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE" });
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const rows = (accounts.data ?? []).filter((row) => showArchived || row.status === "ACTIVE");
  const columns: DataTableColumn<LedgerAccountSummary>[] = [
    { id: "code", header: t("code"), accessor: (row) => <span className="tabular-nums">{row.code}</span> },
    {
      id: "name",
      header: t("name"),
      accessor: (row) => (
        <Link className="text-brand underline" href={`/accounting/accounts/${row.id}`}>
          {row.name}
        </Link>
      ),
    },
    { id: "type", header: t("type"), accessor: (row) => t(`accountType.${row.type}`) },
    {
      id: "kind",
      header: t("kind"),
      accessor: (row) =>
        row.status === "ARCHIVED" ? (
          <Badge>{t("archived")}</Badge>
        ) : row.systemKey ? (
          <Badge variant="info">{t("system")}</Badge>
        ) : (
          <Badge variant="neutral">{t("custom")}</Badge>
        ),
    },
    { id: "balance", header: t("balance"), align: "end", accessor: (row) => formatMoney(row.balance) },
  ];

  return (
    <div>
      <PageHeader title={t("chartTitle")} description={t("chartDescription")}>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
          {t("showArchived")}
        </label>
        {canManage ? <Button onClick={() => setEditing(null)}>{t("addAccount")}</Button> : null}
      </PageHeader>
      <div className="mt-6">
        <DataTable
          caption={t("chartTitle")}
          columns={columns}
          data={rows}
          getRowId={(row) => row.id}
          isLoading={accounts.isLoading}
          error={accounts.isError ? userFacingError(accounts.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => accounts.refetch()}
          emptyTitle={t("noAccounts")}
          rowActions={
            canManage
              ? (row) => (
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(row)}>
                      {tc("edit")}
                    </Button>
                    {row.systemKey ? null : (
                      <Button size="sm" variant="ghost" disabled={update.isPending} onClick={() => toggle(row)}>
                        {row.status === "ACTIVE" ? t("archive") : t("restore")}
                      </Button>
                    )}
                  </div>
                )
              : undefined
          }
        />
      </div>
      {editing !== undefined ? <AccountModal account={editing} onClose={() => setEditing(undefined)} /> : null}
    </div>
  );
}
