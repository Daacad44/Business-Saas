"use client";

import type { ApiKeySummary } from "@daljir/types";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { usePermissions } from "@/lib/permissions";
import { useApiKeys, useCreateKey, useRevokeKey } from "../hooks";
import { SecretReveal } from "./secret-reveal";

const SCOPES = [
  "inventory.read",
  "customers.read",
  "customers.create",
  "sales.read",
  "debts.read",
  "debts.collect",
  "reports.read",
] as const;

function CreateKeyModal({ onClose, onCreated }: { onClose: () => void; onCreated: (key: string) => void }) {
  const t = useTranslations("integrations");
  const tc = useTranslations("common");
  const held = usePermissions();
  const create = useCreateKey();
  const [name, setName] = React.useState("");
  const [scopes, setScopes] = React.useState<string[]>(["inventory.read"]);
  const [expires, setExpires] = React.useState("365");
  const [error, setError] = React.useState<string>();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(undefined);
    if (!name.trim()) return setError(t("nameRequired"));
    if (scopes.length === 0) return setError(t("chooseScopes"));
    try {
      const created = await create.mutateAsync({
        name: name.trim(),
        scopes,
        ...(expires ? { expiresInDays: Number(expires) } : {}),
      });
      onCreated(created.key ?? "");
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("createKey")}
      preventClose={create.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="key-form" disabled={create.isPending}>
            {t("createKey")}
          </Button>
        </>
      }
    >
      <form id="key-form" className="space-y-4" onSubmit={submit}>
        <TextField label={t("keyName")} required value={name} onChange={(e) => setName(e.target.value)} />
        <fieldset>
          <legend className="text-sm font-medium">{t("scopes")}</legend>
          <p className="text-xs text-muted">{t("scopesHelp")}</p>
          <div className="mt-2 space-y-2">
            {SCOPES.map((scope) => (
              <label key={scope} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!held.has(scope)}
                  checked={scopes.includes(scope)}
                  onChange={(e) =>
                    setScopes((current) =>
                      e.target.checked ? [...current, scope] : current.filter((v) => v !== scope),
                    )
                  }
                />
                <code>{scope}</code>
                <span className="text-muted">{t(`scope.${scope.replace(".", "_")}`)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <SelectField label={t("expires")} value={expires} onChange={(e) => setExpires(e.target.value)}>
          <option value="30">{t("expiresIn", { days: 30 })}</option>
          <option value="90">{t("expiresIn", { days: 90 })}</option>
          <option value="365">{t("expiresIn", { days: 365 })}</option>
          <option value="">{t("neverExpires")}</option>
        </SelectField>
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

export function ApiKeysPanel() {
  const t = useTranslations("integrations");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const keys = useApiKeys();
  const revoke = useRevokeKey();
  const [creating, setCreating] = React.useState(false);
  const [shown, setShown] = React.useState<string | null>(null);
  const [revoking, setRevoking] = React.useState<ApiKeySummary | null>(null);

  async function confirmRevoke() {
    if (!revoking) return;
    try {
      await revoke.mutateAsync(revoking.id);
      setRevoking(null);
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<ApiKeySummary>[] = [
    {
      id: "name",
      header: t("keyName"),
      accessor: (row) => (
        <div>
          <p className="font-medium">{row.name}</p>
          <code className="text-xs text-muted">dj_{row.prefix}_…</code>
        </div>
      ),
    },
    { id: "scopes", header: t("scopes"), accessor: (row) => <span className="text-xs">{row.scopes.join(", ")}</span> },
    {
      id: "usage",
      header: t("usage"),
      accessor: (row) => (
        <span className="text-xs">
          {t("requests", { count: row.requestCount })}
          {row.lastUsedAt ? ` · ${formatDateTime(row.lastUsedAt)}` : ""}
        </span>
      ),
    },
    {
      id: "status",
      header: t("statusLabel"),
      accessor: (row) =>
        row.revokedAt ? (
          <Badge>{t("revoked")}</Badge>
        ) : row.expiresAt && Date.parse(row.expiresAt) < Date.now() ? (
          <Badge variant="warning">{t("expired")}</Badge>
        ) : (
          <div>
            <Badge variant="success">{t("active")}</Badge>
            <p className="mt-1 text-xs text-muted">
              {row.expiresAt ? t("expiresOn", { date: formatDateTime(row.expiresAt) }) : t("neverExpires")}
            </p>
          </div>
        ),
    },
    { id: "by", header: t("createdBy"), accessor: (row) => row.createdByName ?? "—" },
  ];

  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl">{t("apiKeysTitle")}</h2>
          <p className="max-w-2xl text-sm text-muted">{t("apiKeysHelp")}</p>
        </div>
        <Button onClick={() => setCreating(true)}>{t("createKey")}</Button>
      </div>
      <div className="mt-4">
        <DataTable
          caption={t("apiKeysTitle")}
          columns={columns}
          data={keys.data ?? []}
          getRowId={(row) => row.id}
          isLoading={keys.isLoading}
          error={keys.isError ? userFacingError(keys.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => keys.refetch()}
          emptyTitle={t("noKeys")}
          rowActions={(row) =>
            row.revokedAt ? null : (
              <Button size="sm" variant="ghost" onClick={() => setRevoking(row)}>
                {t("revoke")}
              </Button>
            )
          }
        />
      </div>
      <p className="mt-3 text-sm text-muted">{t("apiUsage")}</p>
      <pre className="mt-2 overflow-auto rounded-xl bg-canvas p-3 text-xs">{`curl -H "Authorization: Bearer dj_…" ${typeof window === "undefined" ? "" : window.location.origin}/api/ext/v1/products`}</pre>
      {creating ? (
        <CreateKeyModal
          onClose={() => setCreating(false)}
          onCreated={(value) => {
            setCreating(false);
            setShown(value);
          }}
        />
      ) : null}
      {shown ? <SecretReveal title={t("yourKey")} value={shown} onClose={() => setShown(null)} /> : null}
      <ConfirmDialog
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        onConfirm={confirmRevoke}
        pending={revoke.isPending}
        destructive
        title={t("revokeTitle", { name: revoking?.name ?? "" })}
        description={t("revokeHelp")}
        confirmLabel={t("revoke")}
      />
    </section>
  );
}
