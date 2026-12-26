import { CheckCircle2 } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { BrandLogo } from "@/components/brand-logo";
import { LanguageSwitcher } from "@/components/language-switcher";

/**
 * Sign-in, sign-up and password screens: the product story on a navy panel,
 * the form on a white card. On phones only the card shows.
 */
export function AuthLayout({
  children,
  variant = "story",
}: {
  children: React.ReactNode;
  /** "story": headline and features (sign-in). "join": a short welcome (sign-up). */
  variant?: "story" | "join";
}) {
  const t = useTranslations("authLayout");
  const features = ["inventory", "pos", "finance", "branches"] as const;
  return (
    <main className="min-h-screen bg-canvas lg:grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <section className="bg-auth-panel relative hidden overflow-hidden px-12 py-10 text-paper lg:flex lg:flex-col">
        <Link href="/" aria-label="Daljir One" className="self-start">
          <BrandLogo tone="onDark" size="lg" />
        </Link>
        {variant === "story" ? (
          <div className="mt-16 max-w-xl">
            <h2 className="font-display text-5xl font-bold leading-[1.08] tracking-tight">{t("headline")}</h2>
            <p className="mt-6 text-lg text-paper/80">{t("intro")}</p>
            <ul className="mt-8 space-y-4">
              {features.map((key) => (
                <li key={key} className="flex items-center gap-3 text-base font-medium">
                  <CheckCircle2 className="h-6 w-6 shrink-0 fill-brand text-paper" aria-hidden="true" />
                  {t(`features.${key}`)}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="mt-24 max-w-md">
            <Image src="/brand/daljir-one-mark-transparent.png" alt="" width={120} height={120} aria-hidden="true" />
            <h2 className="mt-8 font-display text-5xl font-bold tracking-tight">{t("joinTitle")}</h2>
            <p className="mt-5 text-lg text-paper/80">{t("joinIntro")}</p>
          </div>
        )}
        <div className="pointer-events-none relative mt-auto pt-10" aria-hidden="true">
          <Image
            src="/brand/illustration-devices.png"
            alt=""
            width={580}
            height={330}
            className="w-[min(100%,520px)]"
            style={{
              maskImage: "radial-gradient(closest-side, black 70%, transparent 100%)",
              WebkitMaskImage: "radial-gradient(closest-side, black 70%, transparent 100%)",
            }}
          />
        </div>
      </section>
      <section className="flex min-h-screen flex-col px-4 py-6 sm:px-8">
        <div className="flex items-center justify-end">
          <LanguageSwitcher />
        </div>
        <div className="flex flex-1 items-center justify-center py-8">
          <div className="w-full max-w-[460px] rounded-3xl border border-line/80 bg-paper p-7 shadow-[var(--shadow-pop)] sm:p-9">
            <div className="mb-6 flex justify-center">
              <BrandLogo size="md" />
            </div>
            {children}
          </div>
        </div>
      </section>
    </main>
  );
}

/** A centred icon for the small password screens. */
export function AuthIcon({ children, tone = "brand" }: { children: React.ReactNode; tone?: "brand" | "success" }) {
  return (
    <div
      className={
        tone === "success"
          ? "mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-50 text-emerald-600"
          : "mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-50 text-brand"
      }
    >
      {children}
    </div>
  );
}
