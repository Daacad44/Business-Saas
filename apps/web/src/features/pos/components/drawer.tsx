"use client";

import type { CashierSessionDetail } from "@daljir/types";
import { CloudOff, RefreshCw, Wallet } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Card } from "@/components/ui/form";
import { SelectField, TextareaField, TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { formatDateTime, formatMoney } from "@/lib/format";
import { isNonNegativeDecimal, userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useCloseSession, useOpenSession, useTerminals } from "../hooks";
import type { SyncState } from "../use-offline-sync";

/** No open drawer yet: pick a till and count the float. */
export function OpenDrawerPanel() {
  const t = useTranslations("pos.drawer");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canManage = useHasPermission("pos.manage");
  const terminals = useTerminals();
  const openSession = useOpenSession();
  const [terminalId, setTerminalId] = React.useState("");
  const [float, setFloat] = React.useState("0.00");
  const [error, setError] = React.useState<string>();
  const selected = terminalId || terminals.data?.[0]?.id || "";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    if (!isNonNegativeDecimal(float)) {
      setError(t("floatInvalid"));
      return;
    }
    try {
      await openSession.mutateAsync({ terminalId: selected, openingFloat: Number(float) });
      toast({ title: t("opened"), variant: "success" });
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  if (terminals.isLoading) return <Skeleton className="h-64 w-full max-w-md" />;
  if (terminals.isError) {
    return (
      <ErrorState
        description={userFacingError(terminals.error, tc("error"), tc("forbidden"))}
        onRetry={() => terminals.refetch()}
      />
    );
  }
  if ((terminals.data ?? []).length === 0) {
    return (
      <EmptyState
        icon={Wallet}
        title={t("noTills")}
        description={canManage ? t("noTillsManager") : t("noTillsCashier")}
        action={
          canManage ? (
            <Link href="/settings/tills">
              <Button>{t("addTill")}</Button>
            </Link>
          ) : undefined
        }
      />
    );
  }

  return (
    <Card className="mx-auto mt-6 max-w-md">
      <h2 className="font-display text-2xl">{t("openTitle")}</h2>
      <p className="mt-1 text-sm text-muted">{t("openDescription")}</p>
      <form className="mt-4 space-y-4" onSubmit={submit}>
        <SelectField
          label={t("till")}
          required
          value={selected}
          onChange={(event) => setTerminalId(event.target.value)}
        >
          {(terminals.data ?? []).map((terminal) => (
            <option key={terminal.id} value={terminal.id}>
              {terminal.name} · {terminal.warehouseName ?? terminal.code}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t("openingFloat")}
          description={t("openingFloatHint")}
          inputMode="decimal"
          value={float}
          onChange={(event) => setFloat(event.target.value)}
          error={error}
        />
        <Button type="submit" className="w-full" disabled={openSession.isPending || !selected}>
          {t("open")}
        </Button>
      </form>
    </Card>
  );
}

export function CloseDrawerModal({
  session,
  open,
  onClose,
  pendingSync,
}: {
  session: CashierSessionDetail;
  open: boolean;
  onClose: () => void;
  pendingSync: number;
}) {
  const t = useTranslations("pos.drawer");
  const tc = useTranslations("common");
  const tm = useTranslations("sales.method");
  const { toast } = useToast();
  const closeSession = useCloseSession();
  const [counted, setCounted] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [error, setError] = React.useState<string>();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!isNonNegativeDecimal(counted)) {
      setError(t("countedInvalid"));
      return;
    }
    try {
      const closed = await closeSession.mutateAsync({
        id: session.id,
        countedCash: Number(counted),
        closingNotes: notes.trim() || undefined,
      });
      toast({
        title: t("closed"),
        description: t("closedVariance", { variance: formatMoney(closed.cashVariance ?? "0") }),
        variant: Number(closed.cashVariance ?? 0) === 0 ? "success" : "info",
      });
      onClose();
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("closeTitle")}
      description={t("closeDescription")}
      preventClose={closeSession.isPending}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={closeSession.isPending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="close-drawer" disabled={closeSession.isPending}>
            {t("close")}
          </Button>
        </>
      }
    >
      <form id="close-drawer" className="space-y-4" onSubmit={submit}>
        {pendingSync > 0 ? (
          <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            {t("pendingWarning", { count: pendingSync })}
          </p>
        ) : null}
        <dl className="space-y-1 rounded-xl bg-canvas/70 p-3 text-sm">
          <div className="flex justify-between">
            <dt>{t("openingFloat")}</dt>
            <dd>{formatMoney(session.openingFloat)}</dd>
          </div>
          {session.payments.map((row) => (
            <div key={row.method} className="flex justify-between">
              <dt>{tm(row.method)}</dt>
              <dd>
                {formatMoney(row.received)}
                {Number(row.refunded) > 0 ? ` (−${formatMoney(row.refunded)})` : ""}
              </dd>
            </div>
          ))}
          <div className="flex justify-between font-semibold">
            <dt>{t("expectedCash")}</dt>
            <dd>{formatMoney(session.cashInDrawer)}</dd>
          </div>
        </dl>
        <TextField
          label={t("countedCash")}
          required
          inputMode="decimal"
          value={counted}
          onChange={(event) => setCounted(event.target.value)}
          error={error}
        />
        <TextareaField label={t("closingNotes")} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </form>
    </Modal>
  );
}

/** Which drawer is open, how much cash should be in it, and whether sales are waiting to sync. */
export function DrawerBar({
  session,
  sync,
  onClose,
}: {
  session: CashierSessionDetail;
  sync: SyncState & { syncNow: (options?: { force?: boolean }) => void };
  onClose: () => void;
}) {
  const t = useTranslations("pos.drawer");
  const canManage = useHasPermission("pos.manage");
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-paper px-4 py-3 text-sm">
      <Wallet className="h-4 w-4 text-brand" aria-hidden="true" />
      <span className="font-semibold">{session.terminalName}</span>
      <span className="text-muted">{t("inDrawer", { amount: formatMoney(session.cashInDrawer) })}</span>
      <span className="text-muted">{t("salesSoFar", { count: session.salesCount })}</span>
      {sync.online ? null : (
        <Badge variant="warning">
          <CloudOff className="mr-1 inline h-3 w-3" aria-hidden="true" />
          {t("offline")}
        </Badge>
      )}
      {sync.pending > 0 ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => sync.syncNow({ force: true })}
          disabled={sync.syncing || !sync.online}
          title={sync.nextRetryAt ? t("nextRetry", { time: formatDateTime(sync.nextRetryAt) }) : undefined}
        >
          <RefreshCw className={sync.syncing ? "h-3 w-3 animate-spin" : "h-3 w-3"} aria-hidden="true" />
          {t("pending", { count: sync.pending })}
        </Button>
      ) : null}
      {sync.error ? <span className="text-xs text-red-700">{t("syncError", { error: sync.error })}</span> : null}
      <div className="ml-auto flex flex-wrap gap-2">
        <Link href="/pos/sessions">
          <Button size="sm" variant="ghost">
            {t("history")}
          </Button>
        </Link>
        {canManage ? (
          <Link href="/pos/offline-sales">
            <Button size="sm" variant="ghost">
              {t("offlineSales")}
            </Button>
          </Link>
        ) : null}
        <Button size="sm" variant="secondary" onClick={onClose} disabled={!sync.online}>
          {t("close")}
        </Button>
      </div>
    </div>
  );
}
