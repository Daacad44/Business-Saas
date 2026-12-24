"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useState } from "react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { Card, FieldError, Input, Label } from "@/components/ui/form";
import { errorMessage } from "@/lib/api-errors";
import { resetPassword } from "@/lib/auth";
import { BrandLogo } from "@/components/brand-logo";

function ResetPasswordForm() {
  const t = useTranslations("password");
  const token = useSearchParams().get("token") ?? "";
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string>();

  async function onSubmit(formData: FormData) {
    setError(undefined);
    try {
      await resetPassword(token, String(formData.get("password")));
      setDone(true);
    } catch (err) {
      setError(errorMessage(err, t("failed")));
    }
  }

  return (
    <Card>
      <h1 className="font-display text-3xl">{t("resetTitle")}</h1>
      <p className="mt-2 text-sm text-muted" role="status">
        {done ? t("done") : t("resetBody")}
      </p>
      {done ? null : (
        <form action={onSubmit} className="mt-6 space-y-4">
          <div>
            <Label htmlFor="password">{t("newPassword")}</Label>
            <Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required />
          </div>
          <FieldError message={error} />
          <Button type="submit" className="w-full">
            {t("save")}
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
        <ResetPasswordForm />
      </Suspense>
    </main>
  );
}
