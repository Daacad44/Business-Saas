"use client";

import type { PaymentAccountSummary, PaymentAccountType, PaymentMethod } from "@daljir/types";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useCreatePaymentAccount, usePaymentAccounts, useUpdatePaymentAccount } from "../hooks";
import { PageHeader } from "./shared";

const TYPES: readonly PaymentAccountType[] = ["CASH", "BANK", "MOBILE_MONEY"];
const METHODS: readonly PaymentMethod[] = [
  "CASH",
  "EVC_PLUS",
  "ZAAD",
  "SAHAL",
  "MOBILE_MONEY",
  "BANK_TRANSFER",
  "CARD",
  "OTHER",
];

function PaymentAccountModal({ account, onClose }: { account: PaymentAccountSummary | null; onClose: () => void }) {
  const t = useTranslations("accounting");
  const tm = (method: PaymentMethod) => t(`method.${method}`);
  const tc = useTranslations("common");
  const { toast } = useToast();
  const create = useCreatePaymentAccount();
  const update = useUpdatePaymentAccount();
  const [name, setName] = React.useState(account?.name ?? "");
  const [type, setType] = React.useState<PaymentAccountType>(account?.type ?? "BANK");
  const [methods, setMethods] = React.useState<PaymentMethod[]>(account?.methods ?? []);
  const [error, setError] = React.useState<string>();
  const pending = create.isPending || update.isPending;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return setError(t("nameRequired"));
    try {
      if (account) await update.mutateAsync({ id: account.id, name: name.trim(), methods });
      else await create.mutateAsync({ name: name.trim(), type, methods });
      toast({ title: t("paymentAccountSaved"), variant: "success" });
      onClose();
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={account ? t("editPaymentAccount") : t("addPaymentAccount")}
      preventClose={pending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="payment-account-form" disabled={pending}>
            {account ? tc("save") : tc("create")}
          </Button>
        </>
      }
    >
      <form id="payment-account-form" className="space-y-4" onSubmit={submit}>
        <TextField label={t("name")} required value={name} onChange={(event) => setName(event.target.value)} />
        <SelectField
          label={t("type")}
          value={type}
          disabled={Boolean(account)}
          onChange={(event) => setType(event.target.value as PaymentAccountType)}
        >
          {TYPES.map((value) => (
            <option key={value} value={value}>
              {t(`paymentAccountType.${value}`)}
            </option>
          ))}
        </SelectField>
        <fieldset>
          <legend className="text-sm font-medium">{t("methods")}</legend>
          <p className="text-xs text-muted">{t("methodsHelp")}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {METHODS.map((method) => (
              <label key={method} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={methods.includes(method)}
                  onChange={(event) =>
                    setMethods((current) =>
                      event.target.checked ? [...current, method] : current.filter((value) => value !== method),
                    )
                  }
                />
                {tm(method)}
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

export function PaymentAccountsPage() {
  const t = useTranslations("accounting");
  const tm = (method: PaymentMethod) => t(`method.${method}`);
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canManage = useHasPermission("accounting.manage");
  const accounts = usePaymentAccounts();
  const update = useUpdatePaymentAccount();
  const [editing, setEditing] = React.useState<PaymentAccountSummary | null | undefined>(undefined);

  async function toggle(account: PaymentAccountSummary) {
    try {
      await update.mutateAsync({ id: account.id, status: account.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE" });
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<PaymentAccountSummary>[] = [
    { id: "name", header: t("name"), accessor: (row) => row.name },
    { id: "type", header: t("type"), accessor: (row) => t(`paymentAccountType.${row.type}`) },
    { id: "ledger", header: t("ledgerAccount"), accessor: (row) => row.accountName },
    {
      id: "methods",
      header: t("methods"),
      accessor: (row) => (row.methods.length ? row.methods.map((method) => tm(method)).join(", ") : "—"),
    },
    {
      id: "status",
      header: t("statusLabel"),
      accessor: (row) =>
        row.status === "ACTIVE" ? <Badge variant="success">{t("active")}</Badge> : <Badge>{t("archived")}</Badge>,
    },
    { id: "balance", header: t("balance"), align: "end", accessor: (row) => formatMoney(row.balance) },
  ];

  return (
    <div>
      <PageHeader title={t("paymentAccountsTitle")} description={t("paymentAccountsDescription")}>
        {canManage ? <Button onClick={() => setEditing(null)}>{t("addPaymentAccount")}</Button> : null}
      </PageHeader>
      <div className="mt-6">
        <DataTable
          caption={t("paymentAccountsTitle")}
          columns={columns}
          data={accounts.data ?? []}
          getRowId={(row) => row.id}
          isLoading={accounts.isLoading}
          error={accounts.isError ? userFacingError(accounts.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => accounts.refetch()}
          emptyTitle={t("noPaymentAccounts")}
          rowActions={
            canManage
              ? (row) => (
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(row)}>
                      {tc("edit")}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={update.isPending} onClick={() => toggle(row)}>
                      {row.status === "ACTIVE" ? t("archive") : t("restore")}
                    </Button>
                  </div>
                )
              : undefined
          }
        />
      </div>
      {editing !== undefined ? <PaymentAccountModal account={editing} onClose={() => setEditing(undefined)} /> : null}
    </div>
  );
}
