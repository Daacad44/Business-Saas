"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SessionPayload } from "@daljir/types";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Card, FieldError, Input, Label } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/api-errors";
import { getSession } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";

type OwnSession = {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  current: boolean;
};

/** Name and phone. The phone is how WhatsApp knows it is you (assistant, morning brief). */
function ProfileCard({ fullName, phone }: { fullName: string; phone: string | null }) {
  const t = useTranslations("account");
  const common = useTranslations("common");
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = React.useState(fullName);
  const [number, setNumber] = React.useState(phone ?? "");
  const [error, setError] = React.useState<string>();
  const save = useMutation({
    mutationFn: () =>
      api<SessionPayload>("/auth/me", { method: "PATCH", body: JSON.stringify({ fullName: name, phone: number }) }),
    onSuccess: (session) => {
      queryClient.setQueryData(["session"], session);
      setError(undefined);
      toast({ title: t("profileSaved"), variant: "success" });
    },
    onError: (err) => setError(errorMessage(err, common("error"))),
  });
  return (
    <Card>
      <h2 className="font-display text-2xl">{t("profile")}</h2>
      <p className="mt-1 text-sm text-muted">{t("profileBody")}</p>
      <form
        className="mt-4 grid gap-4 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <div>
          <Label htmlFor="fullName">{t("fullName")}</Label>
          <Input id="fullName" value={name} onChange={(event) => setName(event.target.value)} required minLength={2} />
        </div>
        <div>
          <Label htmlFor="phone">{t("phone")}</Label>
          <Input
            id="phone"
            type="tel"
            inputMode="tel"
            placeholder="+252 61 ..."
            value={number}
            onChange={(event) => setNumber(event.target.value)}
          />
        </div>
        <div className="sm:col-span-2">
          <FieldError message={error} />
          <Button type="submit" disabled={save.isPending}>
            {t("saveProfile")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

export default function AccountPage() {
  const t = useTranslations("account");
  const common = useTranslations("common");
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const me = useQuery({ queryKey: ["session"], queryFn: getSession });
  const sessions = useQuery({ queryKey: ["own-sessions"], queryFn: () => api<OwnSession[]>("/auth/sessions") });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/auth/sessions/${id}`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["own-sessions"] }),
    onError: (error) => toast({ title: errorMessage(error, common("error")), variant: "error" }),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">{t("title")}</h1>
        <p className="mt-2 text-muted">
          {me.data?.user.fullName} · {me.data?.user.email}
        </p>
      </div>
      {me.data ? (
        <ProfileCard key={me.data.user.id} fullName={me.data.user.fullName} phone={me.data.user.phone} />
      ) : null}
      <Card>
        <h2 className="font-display text-2xl">{t("sessions")}</h2>
        <p className="mt-1 text-sm text-muted">{t("sessionsBody")}</p>
        {sessions.isLoading ? <p className="mt-4 text-muted">{common("loading")}</p> : null}
        {sessions.isError ? (
          <ErrorState description={errorMessage(sessions.error, common("error"))} onRetry={() => sessions.refetch()} />
        ) : null}
        <ul className="mt-4 divide-y divide-line">
          {(sessions.data ?? []).map((session) => (
            <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{session.userAgent ?? t("unknownDevice")}</p>
                <p className="text-xs text-muted">
                  {session.ipAddress} · {formatDateTime(session.createdAt)}
                </p>
              </div>
              {session.current ? (
                <Badge>{t("thisDevice")}</Badge>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(session.id)}
                >
                  {t("signOut")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
