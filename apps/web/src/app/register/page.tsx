"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Lock, Mail, Phone, User } from "lucide-react";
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
import { register } from "@/lib/auth";
import { homePath } from "@/lib/navigation";

function RegisterForm() {
  const t = useTranslations("auth");
  const tl = useTranslations("authLayout");
  const nav = useTranslations("nav");
  const router = useRouter();
  const queryClient = useQueryClient();
  const search = useSearchParams();
  const invitationToken = search.get("invite") ?? undefined;
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function onSubmit(formData: FormData) {
    setError(undefined);
    if (formData.get("password") !== formData.get("confirmPassword")) {
      setError(tl("passwordsDiffer"));
      return;
    }
    setPending(true);
    try {
      const session = await register({
        fullName: String(formData.get("fullName")),
        email: String(formData.get("email")),
        password: String(formData.get("password")),
        phone: String(formData.get("phone") || "") || undefined,
        invitationToken,
      });
      queryClient.clear();
      queryClient.setQueryData(["session"], session);
      const membership = session.currentMembership;
      router.push(membership ? homePath(membership) : "/onboarding");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to register");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <h1 className="font-display text-[26px] font-bold tracking-tight">{t("registerTitle")}</h1>
      <p className="mt-2 text-sm text-muted">{t("registerBody")}</p>
      {invitationToken ? (
        <p className="mt-3 rounded-xl bg-blue-50 px-3 py-2 text-sm text-brand">{t("inviteNote")}</p>
      ) : null}
      <form action={onSubmit} className="mt-6 space-y-3">
        <IconField id="fullName" label={t("fullName")} icon={User} autoComplete="name" required minLength={2} />
        <IconField id="email" label={t("email")} icon={Mail} type="email" autoComplete="email" required />
        <IconField
          id="phone"
          label={tl("phoneHint")}
          icon={Phone}
          type="tel"
          autoComplete="tel"
          placeholder="+252 61 ..."
        />
        <IconField
          id="password"
          label={t("password")}
          icon={Lock}
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
        />
        <IconField
          id="confirmPassword"
          label={tl("confirmPassword")}
          icon={Lock}
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
        />
        <FieldError message={error} />
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {t("submitRegister")}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </form>
      <GoogleButton invite={invitationToken} />
      <p className="mt-6 text-center text-sm text-muted">
        {t("haveAccount")}{" "}
        <Link
          href={invitationToken ? `/login?invite=${encodeURIComponent(invitationToken)}` : "/login"}
          className="font-semibold text-brand hover:underline"
        >
          {nav("login")}
        </Link>
      </p>
    </>
  );
}

export default function RegisterPage() {
  return (
    <AuthLayout variant="join">
      <Suspense>
        <RegisterForm />
      </Suspense>
    </AuthLayout>
  );
}
