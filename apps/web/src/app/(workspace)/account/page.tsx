"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Card } from "@/components/ui/form";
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
        <h1 className="font-display text-4xl">{t("title")}</h1>
        <p className="mt-2 text-muted">
          {me.data?.user.fullName} · {me.data?.user.email}
        </p>
      </div>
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
