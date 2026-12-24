"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Suspense, useState } from "react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { Card, FieldError, Input, Label } from "@/components/ui/form";
import { errorMessage } from "@/lib/api-errors";
import { forgotPassword } from "@/lib/auth";
import { BrandLogo } from "@/components/brand-logo";

function ForgotPasswordForm() {
  const t = useTranslations("password");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string>();

  async function onSubmit(formData: FormData) {
    setError(undefined);
    try {
      await forgotPassword(String(formData.get("email")));
      setSent(true);
    } catch (err) {
      setError(errorMessage(err, t("failed")));
    }
  }

  return (
    <Card>
      <h1 className="font-display text-3xl">{t("forgotTitle")}</h1>
      <p className="mt-2 text-sm text-muted" role="status">
        {sent ? t("sent") : t("forgotBody")}
      </p>
      {sent ? null : (
        <form action={onSubmit} className="mt-6 space-y-4">
          <div>
            <Label htmlFor="email">{t("email")}</Label>
            <Input id="email" name="email" type="email" autoComplete="email" required />
          </div>
          <FieldError message={error} />
          <Button type="submit" className="w-full">
            {t("send")}
          </Button>
        </form>
      )}
      <Link href="/login" className="mt-4 inline-block text-sm font-semibold text-brand">
        {t("backToLogin")}
      </Link>
    </Card>
  );
}

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4">
      <div className="mb-6 flex items-center justify-between">
        <Link href="/" aria-label="Daljir One">
          <BrandLogo />
        </Link>
        <LanguageSwitcher />
      </div>
      <Suspense>
        <ForgotPasswordForm />
      </Suspense>
    </main>
  );
}
