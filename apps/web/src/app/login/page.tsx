"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useState } from "react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { Card, FieldError, Input, Label } from "@/components/ui/form";
import { ApiError } from "@/lib/api";
import { homePath } from "@/lib/navigation";
import { acceptInvitation, login } from "@/lib/auth";
import { BrandLogo } from "@/components/brand-logo";

function LoginForm() {
  const t = useTranslations("auth");
  const nav = useTranslations("nav");
  const router = useRouter();
  const queryClient = useQueryClient();
  const invitationToken = useSearchParams().get("invite");
  const [error, setError] = useState<string>();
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
    <Card>
      <h1 className="font-display text-3xl">{t("loginTitle")}</h1>
      <p className="mt-2 text-sm text-muted">{t("loginBody")}</p>
      {invitationToken ? <p className="mt-3 text-sm text-brand">{t("inviteNote")}</p> : null}
      <form action={onSubmit} className="mt-6 space-y-4">
        <div>
          <Label htmlFor="email">{t("email")}</Label>
          <Input id="email" name="email" type="email" required />
        </div>
        <div>
          <Label htmlFor="password">{t("password")}</Label>
          <Input id="password" name="password" type="password" minLength={10} required />
        </div>
        <Link href="/forgot-password" className="inline-block text-sm font-semibold text-brand">
          {t("forgot")}
        </Link>
        <FieldError message={error} />
        <Button type="submit" className="w-full" disabled={pending}>
          {t("submitLogin")}
        </Button>
      </form>
      <p className="mt-4 text-sm text-muted">
        {t("noAccount")}{" "}
        <Link href="/register" className="font-semibold text-brand">
          {nav("register")}
        </Link>
      </p>
    </Card>
  );
}

export default function LoginPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4">
      <div className="mb-6 flex items-center justify-between">
        <Link href="/" aria-label="Daljir One">
          <BrandLogo />
        </Link>
        <LanguageSwitcher />
      </div>
      <Suspense>
        <LoginForm />
      </Suspense>
    </main>
  );
}
