"use client";

import type { IntegrationAccountSummary, IntegrationProvider } from "@daljir/types";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useAccounts, useCreateAccount, useDeleteAccount, useTestAccount, useUpdateAccount } from "../hooks";

type Field = { key: string; secret?: boolean; optional?: boolean };
const FIELDS: Record<IntegrationProvider, Field[]> = {
  WAAFIPAY: [
    { key: "merchantUid" },
    { key: "apiUserId" },
    { key: "apiKey", secret: true },
    { key: "baseUrl", optional: true },
  ],
  SANDBOX_PAYMENTS: [],
  WHATSAPP_CLOUD: [
    { key: "phoneNumberId" },
    { key: "accessToken", secret: true },
    { key: "appSecret", secret: true },
    { key: "verifyToken", secret: true },
  ],
  SMS_HTTP: [{ key: "apiUrl" }, { key: "senderId", optional: true }, { key: "apiKey", secret: true }],
};
const PROVIDERS: IntegrationProvider[] = ["WAAFIPAY", "SANDBOX_PAYMENTS", "WHATSAPP_CLOUD", "SMS_HTTP"];

function AccountModal({
  provider,
  account,
  onClose,
}: {
  provider: IntegrationProvider;
  account: IntegrationAccountSummary | null;
  onClose: () => void;
}) {
  const t = useTranslations("integrations");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const create = useCreateAccount();
  const update = useUpdateAccount();
  const [values, setValues] = React.useState<Record<string, string>>(() => ({ ...(account?.config ?? {}) }));
  const [error, setError] = React.useState<string>();
  const pending = create.isPending || update.isPending;
  const fields = FIELDS[provider];

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(undefined);
    const config: Record<string, string> = {};
    const secrets: Record<string, string> = {};
    for (const field of fields) {
      const value = (values[field.key] ?? "").trim();
      if (!value) {
        // Editing: an empty secret box keeps the saved one.
        if (field.optional || (field.secret && account)) continue;
        return setError(t("fieldRequired", { field: t(`field.${field.key}`) }));
      }
      (field.secret ? secrets : config)[field.key] = value;
    }
    try {
      if (account) {
        await update.mutateAsync({
          id: account.id,
          config,
          ...(Object.keys(secrets).length ? { secrets } : {}),
        });
      } else {
        await create.mutateAsync({ provider, config, secrets });
      }
      toast({ title: t("accountSaved"), variant: "success" });
      onClose();
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t(account ? "editProvider" : "connectProvider", { provider: t(`provider.${provider}.name`) })}
      preventClose={pending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="account-form" disabled={pending}>
            {account ? tc("save") : t("connect")}
          </Button>
        </>
      }
    >
      <form id="account-form" className="space-y-4" onSubmit={submit}>
        <p className="text-sm text-muted">{t(`provider.${provider}.help`)}</p>
        {fields.map((field) => (
          <TextField
            key={field.key}
            label={t(`field.${field.key}`)}
            type={field.secret ? "password" : "text"}
            autoComplete="off"
            required={!field.optional && !(field.secret && account)}
            placeholder={field.secret && account?.secretsSet.includes(field.key) ? t("secretKept") : undefined}
            value={values[field.key] ?? ""}
            onChange={(e) => setValues((current) => ({ ...current, [field.key]: e.target.value }))}
          />
        ))}
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

function TestModal({ account, onClose }: { account: IntegrationAccountSummary; onClose: () => void }) {
  const t = useTranslations("integrations");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const test = useTestAccount();
  const [to, setTo] = React.useState("");
  async function run(event: React.FormEvent) {
    event.preventDefault();
    try {
      const result = await test.mutateAsync({ id: account.id, to: account.kind === "MESSAGING" ? to : undefined });
      toast({
        title: result.ok ? t("testOk") : (result.error ?? t("testFailed")),
        variant: result.ok ? "success" : "error",
      });
      onClose();
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("testTitle")}
      preventClose={test.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={test.isPending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="test-form" disabled={test.isPending}>
            {t("runTest")}
          </Button>
        </>
      }
    >
      <form id="test-form" className="space-y-4" onSubmit={run}>
        <p className="text-sm text-muted">
          {account.kind === "MESSAGING" ? t("testMessagingHelp") : t("testPaymentHelp")}
        </p>
        {account.kind === "MESSAGING" ? (
          <TextField label={t("testPhone")} type="tel" required value={to} onChange={(e) => setTo(e.target.value)} />
        ) : null}
      </form>
    </Modal>
  );
}

export function ProvidersPanel() {
  const t = useTranslations("integrations");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const accounts = useAccounts();
  const update = useUpdateAccount();
  const remove = useDeleteAccount();
  const [editing, setEditing] = React.useState<{
    provider: IntegrationProvider;
    account: IntegrationAccountSummary | null;
  } | null>(null);
  const [testing, setTesting] = React.useState<IntegrationAccountSummary | null>(null);
  const [removing, setRemoving] = React.useState<IntegrationAccountSummary | null>(null);

  async function toggle(account: IntegrationAccountSummary) {
    try {
      await update.mutateAsync({ id: account.id, status: account.status === "ACTIVE" ? "DISABLED" : "ACTIVE" });
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }
  async function confirmRemove() {
    if (!removing) return;
    try {
      await remove.mutateAsync(removing.id);
      setRemoving(null);
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  if (accounts.isLoading) return <Skeleton className="h-48 w-full" />;
  const byProvider = new Map((accounts.data ?? []).map((row) => [row.provider, row]));

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {PROVIDERS.map((provider) => {
        const account = byProvider.get(provider) ?? null;
        return (
          <section key={provider} className="flex flex-col gap-3 rounded-3xl border border-line bg-paper p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-xl">{t(`provider.${provider}.name`)}</h3>
                <p className="text-sm text-muted">{t(`provider.${provider}.summary`)}</p>
              </div>
              {account ? (
                <Badge variant={account.status === "ACTIVE" ? "success" : "neutral"}>
                  {account.status === "ACTIVE" ? t("connected") : t("disabled")}
                </Badge>
              ) : null}
            </div>
            {account ? (
              <div className="space-y-1 text-sm">
                {Object.entries(account.config).map(([key, value]) => (
                  <p key={key}>
                    <span className="text-muted">{t(`field.${key}`)}:</span> {value}
                  </p>
                ))}
                {account.secretsSet.length ? (
                  <p className="text-muted">{t("secretsSaved", { count: account.secretsSet.length })}</p>
                ) : null}
                {account.callbackUrl ? (
                  <p className="break-all">
                    <span className="text-muted">{t("callbackUrl")}:</span> <code>{account.callbackUrl}</code>
                  </p>
                ) : null}
                {account.lastCheckedAt ? (
                  <p className={account.lastError ? "text-red-700" : "text-emerald-700"}>
                    {account.lastError ?? t("lastCheckOk", { time: formatDateTime(account.lastCheckedAt) })}
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="mt-auto flex flex-wrap gap-2">
              {account ? (
                <>
                  <Button size="sm" variant="secondary" onClick={() => setTesting(account)}>
                    {t("test")}
                  </Button>
                  {FIELDS[provider].length ? (
                    <Button size="sm" variant="ghost" onClick={() => setEditing({ provider, account })}>
                      {tc("edit")}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" disabled={update.isPending} onClick={() => toggle(account)}>
                    {account.status === "ACTIVE" ? t("disable") : t("enable")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(account)}>
                    {t("disconnect")}
                  </Button>
                </>
              ) : (
                <Button size="sm" onClick={() => setEditing({ provider, account: null })}>
                  {t("connect")}
                </Button>
              )}
            </div>
          </section>
        );
      })}
      {editing ? (
        <AccountModal provider={editing.provider} account={editing.account} onClose={() => setEditing(null)} />
      ) : null}
      {testing ? <TestModal account={testing} onClose={() => setTesting(null)} /> : null}
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={confirmRemove}
        pending={remove.isPending}
        destructive
        title={removing ? t("disconnectTitle", { provider: t(`provider.${removing.provider}.name`) }) : ""}
        description={t("disconnectHelp")}
        confirmLabel={t("disconnect")}
      />
    </div>
  );
}
