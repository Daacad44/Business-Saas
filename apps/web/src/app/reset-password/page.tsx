"use client";

import { ArrowLeft, ArrowRight, Check, KeyRound, Lock } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useState } from "react";
import { AuthIcon, AuthLayout } from "@/components/auth/auth-layout";
import { IconField } from "@/components/auth/icon-field";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/form";
import { errorMessage } from "@/lib/api-errors";
import { resetPassword } from "@/lib/auth";

function ResetPasswordForm() {
  const t = useTranslations("password");
  const tl = useTranslations("authLayout");
  const nav = useTranslations("nav");
  const token = useSearchParams().get("token") ?? "";
  const [done, setDone] = useState(false);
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
      await resetPassword(token, String(formData.get("password")));
      setDone(true);
    } catch (err) {
      setError(errorMessage(err, t("failed")));
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return (
      <div className="text-center">
        <AuthIcon tone="success">
          <Check className="h-10 w-10" strokeWidth={3} aria-hidden="true" />
        </AuthIcon>
        <h1 className="font-display text-[26px] font-bold tracking-tight">{tl("resetDoneTitle")}</h1>
        <p className="mt-2 text-sm text-muted" role="status">
          {t("done")}
        </p>
        <Link href="/login" className="mt-8 block">
          <Button size="lg" className="w-full">
            {nav("login")}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="text-center">
      <AuthIcon>
        <KeyRound className="h-8 w-8" aria-hidden="true" />
      </AuthIcon>
      <h1 className="font-display text-[26px] font-bold tracking-tight">{t("resetTitle")}</h1>
      <p className="mt-2 text-sm text-muted">{t("resetBody")}</p>
      <form action={onSubmit} className="mt-6 space-y-3 text-left">
        <IconField
          id="password"
          label={t("newPassword")}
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
          {t("save")}
        </Button>
      </form>
      <Link
        href="/login"
        className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-ink hover:text-brand"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        {t("backToLogin")}
      </Link>
    </div>
  );
}

export default function Page() {
  return (
    <AuthLayout>
      <Suspense>
        <ResetPasswordForm />
      </Suspense>
    </AuthLayout>
  );
}
