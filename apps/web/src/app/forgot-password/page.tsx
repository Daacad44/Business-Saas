"use client";

import { ArrowLeft, ArrowRight, Lock, Mail, MailCheck } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Suspense, useState } from "react";
import { AuthIcon, AuthLayout } from "@/components/auth/auth-layout";
import { IconField } from "@/components/auth/icon-field";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/form";
import { ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/api-errors";
import { forgotPassword } from "@/lib/auth";

function ForgotPasswordForm() {
  const t = useTranslations("password");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function onSubmit(formData: FormData) {
    setError(undefined);
    setPending(true);
    try {
      await forgotPassword(String(formData.get("email")));
      setSent(true);
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === "EMAIL_NOT_CONFIGURED"
          ? t("notConfigured")
          : errorMessage(err, t("failed")),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="text-center">
      <AuthIcon>
        {sent ? <MailCheck className="h-8 w-8" aria-hidden="true" /> : <Lock className="h-8 w-8" aria-hidden="true" />}
      </AuthIcon>
      <h1 className="font-display text-[26px] font-bold tracking-tight">{t("forgotTitle")}</h1>
      <p className="mt-2 text-sm text-muted" role="status">
        {sent ? t("sent") : t("forgotBody")}
      </p>
      {sent ? null : (
        <form action={onSubmit} className="mt-6 space-y-4 text-left">
          <IconField id="email" label={t("email")} icon={Mail} type="email" autoComplete="email" required />
          <FieldError message={error} />
          <Button type="submit" size="lg" className="w-full" disabled={pending}>
            {t("send")}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </form>
      )}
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
        <ForgotPasswordForm />
      </Suspense>
    </AuthLayout>
  );
}
