"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Lock, Mail } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useState } from "react";
import { AuthLayout } from "@/components/auth/auth-layout";
import { GoogleButton } from "@/components/auth/google-button";
import { IconField } from "@/components/auth/icon-field";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/form";
import { ApiError } from "@/lib/api";
import { acceptInvitation, login } from "@/lib/auth";
import { homePath } from "@/lib/navigation";

const GOOGLE_ERRORS = ["google_failed", "google_cancelled", "google_unavailable", "account_disabled", "invite_failed"];

function LoginForm() {
  const t = useTranslations("auth");
  const nav = useTranslations("nav");
  const router = useRouter();
  const queryClient = useQueryClient();
  const search = useSearchParams();
  const invitationToken = search.get("invite");
  const returned = search.get("error");
  // Google sends people back here with ?error= when sign-in did not finish.
  const [error, setError] = useState<string | undefined>(
    returned && GOOGLE_ERRORS.includes(returned) ? t(`googleError.${returned}`) : undefined,
  );
  const [pending, setPending] = useState(false);

  async function onSubmit(formData: FormData) {
    setPending(true);
    setError(undefined);
    try {
      let session = await login(String(formData.get("email")), String(formData.get("password")));
      if (invitationToken) {
        session = await acceptInvitation(invitationToken);
      }
      queryClient.clear();
      queryClient.setQueryData(["session"], session);
      const membership = session.currentMembership;
      router.push(membership ? homePath(membership) : "/onboarding");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to log in");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <h1 className="font-display text-[26px] font-bold tracking-tight">{t("loginTitle")}</h1>
      <p className="mt-2 text-sm text-muted">{t("loginBody")}</p>
      {invitationToken ? (
        <p className="mt-3 rounded-xl bg-blue-50 px-3 py-2 text-sm text-brand">{t("inviteNote")}</p>
      ) : null}
      <form action={onSubmit} className="mt-6 space-y-4">
        <IconField id="email" label={t("email")} icon={Mail} type="email" autoComplete="email" required />
        <IconField
          id="password"
          label={t("password")}
          icon={Lock}
          type="password"
          autoComplete="current-password"
          minLength={10}
          required
        />
        <div className="flex justify-end">
          <Link href="/forgot-password" className="text-sm font-semibold text-brand hover:underline">
            {t("forgot")}
          </Link>
        </div>
        <FieldError message={error} />
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {t("submitLogin")}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </form>
      <GoogleButton invite={invitationToken} />
      <p className="mt-6 text-center text-sm text-muted">
        {t("noAccount")}{" "}
        <Link href="/register" className="font-semibold text-brand hover:underline">
          {nav("register")}
        </Link>
      </p>
    </>
  );
}

export default function LoginPage() {
  return (
    <AuthLayout>
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthLayout>
  );
}
