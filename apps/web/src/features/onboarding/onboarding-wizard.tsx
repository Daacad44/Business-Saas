"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, CheckCircle2, CircleHelp, Info, Store } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import * as React from "react";
import { BrandLogo } from "@/components/brand-logo";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createBusiness, listPlans, listTemplates, type NewBusiness, type PlanOption } from "./api";
import { BUSINESS_TYPES, type BusinessTypeValue, CURRENCIES, TIMEZONES } from "./catalog";

const STEPS = ["type", "details", "settings", "plan", "finish"] as const;
type Step = (typeof STEPS)[number];
/** What each business type gets when no template exists for it (Other). */
const ALL_MODULES = ["inventory", "pos", "purchases", "customers", "reports"];
const MODULE_ORDER = [
  "inventory",
  "products",
  "pos",
  "sales",
  "purchases",
  "customers",
  "expenses",
  "reports",
  "automation",
];

type Details = { name: string; phone: string; email: string; currency: string; timezone: string; locale: "en" | "so" };
type Setup = {
  branchName: string;
  branchCode: string;
  branchAddress: string;
  branchPhone: string;
  warehouseName: string;
  warehouseCode: string;
};

function Stepper({ step, onJump }: { step: number; onJump: (index: number) => void }) {
  const t = useTranslations("onboardingWizard");
  return (
    <ol className="grid grid-cols-5 gap-1" aria-label={t("progress")}>
      {STEPS.map((key, index) => {
        const done = index < step;
        const current = index === step;
        return (
          <li key={key} className="relative flex flex-col items-center text-center">
            {index > 0 ? (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute right-1/2 top-5 h-0.5 w-full -translate-y-1/2",
                  index <= step ? "bg-brand" : "bg-line",
                )}
                style={{ marginRight: "1.5rem", width: "calc(100% - 3rem)" }}
              />
            ) : null}
            <button
              type="button"
              disabled={index > step}
              onClick={() => onJump(index)}
              aria-current={current ? "step" : undefined}
              className={cn(
                "relative z-10 flex h-10 w-10 items-center justify-center rounded-full border-2 text-sm font-bold transition",
                current && "border-brand bg-brand text-paper shadow-[0_6px_16px_-6px_rgb(7_87_248/0.8)]",
                done && "border-brand bg-paper text-brand",
                !current && !done && "border-line bg-paper text-muted",
              )}
            >
              {done ? <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" /> : index + 1}
              <span className="sr-only">{t(`steps.${key}`)}</span>
            </button>
            <span
              aria-hidden="true"
              className={cn(
                "mt-2 text-xs font-semibold sm:text-sm",
                current ? "text-brand" : done ? "text-ink" : "text-muted",
              )}
            >
              {t(`steps.${key}`)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function SidePanel() {
  const t = useTranslations("onboardingWizard");
  return (
    <aside className="bg-auth-panel relative hidden min-h-screen flex-col overflow-hidden px-10 py-10 text-paper lg:flex">
      <BrandLogo tone="onDark" size="lg" />
      <h2 className="mt-14 font-display text-4xl font-bold leading-tight tracking-tight">{t("panel.title")}</h2>
      <p className="mt-4 text-paper/80">{t("panel.intro")}</p>
      <ul className="mt-8 space-y-4">
        {(["fast", "fits", "secure", "scales"] as const).map((key) => (
          <li key={key} className="flex items-center gap-3 font-medium">
            <CheckCircle2 className="h-6 w-6 shrink-0 fill-brand text-paper" aria-hidden="true" />
            {t(`panel.points.${key}`)}
          </li>
        ))}
      </ul>
      <div className="pointer-events-none mt-auto pt-10" aria-hidden="true">
        <Image
          src="/brand/illustration-store.png"
          alt=""
          width={780}
          height={620}
          className="w-full max-w-[360px]"
          style={{
            maskImage: "radial-gradient(closest-side, black 72%, transparent 100%)",
            WebkitMaskImage: "radial-gradient(closest-side, black 72%, transparent 100%)",
          }}
        />
      </div>
    </aside>
  );
}

function PlanCard({ plan, selected, onSelect }: { plan: PlanOption; selected: boolean; onSelect: () => void }) {
  const t = useTranslations("onboardingWizard.plan");
  const free = Number(plan.monthlyPrice) === 0;
  const limit = (value: number | null) => (value === null ? t("unlimited") : String(value));
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={!plan.selfService}
      onClick={onSelect}
      className={cn(
        "relative flex h-full flex-col rounded-2xl border-2 bg-paper p-5 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand",
        selected ? "border-brand bg-blue-50/40 shadow-[var(--shadow-card)]" : "border-line hover:border-brand/40",
        !plan.selfService && "cursor-not-allowed opacity-70",
      )}
    >
      {selected ? (
        <span className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-full bg-brand text-paper">
          <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
        </span>
      ) : null}
      <span className="font-display text-lg font-bold">{plan.name}</span>
      <span className="mt-2 font-display text-3xl font-bold">
        {free ? t("free") : formatMoney(plan.monthlyPrice, { currency: plan.currency })}
        {free ? null : <span className="text-sm font-medium text-muted"> / {t("month")}</span>}
      </span>
      {plan.description ? <span className="mt-2 text-sm text-muted">{plan.description}</span> : null}
      <ul className="mt-4 space-y-1.5 text-sm">
        <li>{t("users", { count: limit(plan.limits.users) })}</li>
        <li>{t("branches", { count: limit(plan.limits.branches) })}</li>
        <li>{t("products", { count: limit(plan.limits.products) })}</li>
      </ul>
      <span className="mt-auto pt-4 text-xs font-semibold">
        {!plan.selfService ? (
          <span className="text-muted">{t("afterPayment")}</span>
        ) : plan.trialDays > 0 ? (
          <span className="text-emerald-700">{t("trial", { days: plan.trialDays })}</span>
        ) : null}
      </span>
    </button>
  );
}

function SummaryRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right font-semibold text-ink">{value}</dd>
    </div>
  );
}

export function OnboardingWizard() {
  const t = useTranslations("onboardingWizard");
  const types = useTranslations("onboarding.types");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [step, setStep] = React.useState(0);
  const [type, setType] = React.useState<BusinessTypeValue>("RETAIL");
  const [details, setDetails] = React.useState<Details>({
    name: "",
    phone: "",
    email: "",
    currency: "USD",
    timezone: "Africa/Mogadishu",
    locale: locale === "en" ? "en" : "so",
  });
  const [setup, setSetup] = React.useState<Setup>({
    branchName: t("defaults.branch"),
    branchCode: "MAIN",
    branchAddress: "",
    branchPhone: "",
    warehouseName: t("defaults.warehouse"),
    warehouseCode: "WH1",
  });
  const [planCode, setPlanCode] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [submitError, setSubmitError] = React.useState<string>();
  const headingRef = React.useRef<HTMLHeadingElement>(null);

  const templates = useQuery({ queryKey: ["business-templates"], queryFn: listTemplates, staleTime: 300_000 });
  const plans = useQuery({ queryKey: ["plans"], queryFn: listPlans, staleTime: 300_000 });
  const template = templates.data?.find((row) => row.businessType === type);
  const modules = template
    ? MODULE_ORDER.filter(
        (key) => template.configuration.modules.includes(key) && key !== "products" && key !== "sales",
      )
    : ALL_MODULES;
  const selfServicePlans = (plans.data ?? []).filter((plan) => plan.selfService);
  const chosenPlan =
    plans.data?.find((plan) => plan.code === planCode) ??
    selfServicePlans.find((plan) => plan.code === "standard") ??
    selfServicePlans[0];

  const create = useMutation({
    mutationFn: (body: NewBusiness) => createBusiness(body),
    onSuccess: ({ session }) => {
      queryClient.clear();
      queryClient.setQueryData(["session"], session);
      router.push("/dashboard");
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "BUSINESS_NAME_TAKEN") {
        setErrors({ name: t("errors.nameTaken") });
        setStep(STEPS.indexOf("details"));
        return;
      }
      setSubmitError(err instanceof ApiError ? err.message : t("failed"));
    },
  });

  React.useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  function validate(index: number) {
    const next: Record<string, string> = {};
    if (STEPS[index] === "details") {
      if (details.name.trim().length < 2) next.name = t("errors.name");
      if (details.phone.trim() && details.phone.trim().length < 7) next.phone = t("errors.phone");
      if (details.email.trim() && !/^\S+@\S+\.\S+$/.test(details.email.trim())) next.email = t("errors.email");
    }
    if (STEPS[index] === "settings") {
      if (setup.branchName.trim().length < 2) next.branchName = t("errors.name");
      if (!setup.branchCode.trim()) next.branchCode = t("errors.code");
      if (setup.warehouseName.trim().length < 2) next.warehouseName = t("errors.name");
      if (!setup.warehouseCode.trim()) next.warehouseCode = t("errors.code");
      if (setup.branchPhone.trim() && setup.branchPhone.trim().length < 7) next.branchPhone = t("errors.phone");
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  const [checkingName, setCheckingName] = React.useState(false);

  async function goNext() {
    if (!validate(step)) return;
    // Business names are unique on Daljir One: say so here, not at the last step.
    if (STEPS[step] === "details") {
      setCheckingName(true);
      try {
        const { available } = await api<{ available: boolean }>(
          `/businesses/name-available?name=${encodeURIComponent(details.name.trim())}`,
        );
        if (!available) {
          setErrors({ name: t("errors.nameTaken") });
          return;
        }
      } catch {
        // If the check cannot run, the server still refuses a taken name when the business is created.
      } finally {
        setCheckingName(false);
      }
    }
    setStep((value) => Math.min(value + 1, STEPS.length - 1));
  }

  function finish() {
    setSubmitError(undefined);
    const optional = (value: string) => value.trim() || undefined;
    create.mutate({
      name: details.name.trim(),
      type,
      phone: optional(details.phone),
      email: optional(details.email),
      currency: details.currency,
      timezone: details.timezone,
      locale: details.locale,
      planCode: chosenPlan?.code,
      branch: {
        name: setup.branchName.trim(),
        code: setup.branchCode.trim(),
        address: optional(setup.branchAddress),
        phone: optional(setup.branchPhone),
      },
      warehouse: { name: setup.warehouseName.trim(), code: setup.warehouseCode.trim() },
    });
  }

  const current: Step = STEPS[step]!;
  const typeName = (value: string) => types(value);

  return (
    <div className="min-h-screen bg-canvas lg:grid lg:grid-cols-[400px_minmax(0,1fr)]">
      <SidePanel />
      <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 lg:py-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="mb-4 lg:hidden">
              <BrandLogo size="sm" />
            </div>
            <h1 className="page-title">{t("title")}</h1>
            <p className="mt-1 text-muted">{t("intro")}</p>
          </div>
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <a href="mailto:support@daljirone.com">
              <Button variant="secondary">
                <CircleHelp className="h-4 w-4" aria-hidden="true" />
                {t("help")}
              </Button>
            </a>
          </div>
        </div>

        <div className="mt-8">
          <Stepper step={step} onJump={(index) => index < step && setStep(index)} />
        </div>

        <section className="mt-8 rounded-2xl border border-line/80 bg-paper p-5 shadow-[var(--shadow-card)] sm:p-7">
          <h2 ref={headingRef} tabIndex={-1} className="font-display text-2xl font-bold focus:outline-none">
            {step + 1}. {t(`headings.${current}`)}
          </h2>
          <p className="mt-1 text-muted">{t(`descriptions.${current}`)}</p>

          {current === "type" ? (
            <>
              <div
                role="radiogroup"
                aria-label={t("headings.type")}
                className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6"
              >
                {BUSINESS_TYPES.map((option) => {
                  const selected = option.value === type;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-type={option.value}
                      onClick={() => setType(option.value)}
                      className={cn(
                        "relative flex h-32 flex-col items-center justify-center gap-2 rounded-2xl border-2 px-2 text-center transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand",
                        selected ? "border-brand bg-blue-50/60" : "border-line bg-paper hover:border-brand/40",
                      )}
                    >
                      {selected ? (
                        <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-brand text-paper">
                          <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
                        </span>
                      ) : null}
                      <option.icon className={cn("h-8 w-8", option.tone)} aria-hidden="true" />
                      <span className="text-sm font-bold leading-tight text-ink">{typeName(option.value)}</span>
                      {t(`typeEnglish.${option.value}`) ? (
                        <span className="text-xs text-muted">({t(`typeEnglish.${option.value}`)})</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              <div className="mt-6 flex items-center gap-6 rounded-2xl bg-blue-50/70 p-5">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-display text-lg font-bold">
                    <Info className="h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
                    {t("chosen", { type: typeName(type) })}
                  </p>
                  <p className="mt-1 text-sm text-ink/80">{t(`typeInfo.${type}`)}</p>
                  <p className="mt-4 text-sm font-semibold">{t("youGet")}</p>
                  {templates.isLoading ? (
                    <Skeleton className="mt-2 h-10 w-80" />
                  ) : (
                    <ul className="mt-2 flex flex-wrap gap-2">
                      {modules.map((key) => (
                        <li
                          key={key}
                          className="rounded-xl border border-line bg-paper px-3 py-2 text-sm font-semibold shadow-sm"
                        >
                          {t(`modules.${key}`)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div
                  className="hidden h-28 w-28 shrink-0 items-center justify-center rounded-3xl bg-gradient-to-br from-brand to-accent text-paper shadow-[0_14px_30px_-12px_rgb(7_87_248/0.8)] sm:flex"
                  aria-hidden="true"
                >
                  <Store className="h-14 w-14" />
                </div>
              </div>
            </>
          ) : null}

          {current === "details" ? (
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <TextField
                id="name"
                label={t("fields.name")}
                required
                autoComplete="organization"
                value={details.name}
                error={errors.name}
                onChange={(event) => setDetails({ ...details, name: event.target.value })}
                wrapperClassName="sm:col-span-2"
              />
              <TextField
                id="phone"
                label={t("fields.phone")}
                type="tel"
                placeholder="+252 61 ..."
                value={details.phone}
                error={errors.phone}
                onChange={(event) => setDetails({ ...details, phone: event.target.value })}
              />
              <TextField
                id="email"
                label={t("fields.email")}
                type="email"
                value={details.email}
                error={errors.email}
                onChange={(event) => setDetails({ ...details, email: event.target.value })}
              />
              <SelectField
                id="currency"
                label={t("fields.currency")}
                value={details.currency}
                onChange={(event) => setDetails({ ...details, currency: event.target.value })}
              >
                {CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {code} — {t(`currencies.${code}`)}
                  </option>
                ))}
              </SelectField>
              <SelectField
                id="timezone"
                label={t("fields.timezone")}
                value={details.timezone}
                onChange={(event) => setDetails({ ...details, timezone: event.target.value })}
              >
                {TIMEZONES.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone.replace("_", " ")}
                  </option>
                ))}
              </SelectField>
              <SelectField
                id="locale"
                label={t("fields.language")}
                value={details.locale}
                onChange={(event) => setDetails({ ...details, locale: event.target.value === "en" ? "en" : "so" })}
              >
                <option value="so">Soomaali</option>
                <option value="en">English</option>
              </SelectField>
            </div>
          ) : null}

          {current === "settings" ? (
            <div className="mt-6 space-y-6">
              <fieldset className="grid gap-4 sm:grid-cols-2">
                <legend className="mb-3 font-semibold">{t("fields.branchGroup")}</legend>
                <TextField
                  id="branchName"
                  label={t("fields.branchName")}
                  required
                  value={setup.branchName}
                  error={errors.branchName}
                  onChange={(event) => setSetup({ ...setup, branchName: event.target.value })}
                />
                <TextField
                  id="branchCode"
                  label={t("fields.branchCode")}
                  required
                  value={setup.branchCode}
                  error={errors.branchCode}
                  onChange={(event) => setSetup({ ...setup, branchCode: event.target.value.toUpperCase() })}
                />
                <TextField
                  id="branchAddress"
                  label={t("fields.branchAddress")}
                  value={setup.branchAddress}
                  onChange={(event) => setSetup({ ...setup, branchAddress: event.target.value })}
                />
                <TextField
                  id="branchPhone"
                  label={t("fields.branchPhone")}
                  type="tel"
                  value={setup.branchPhone}
                  error={errors.branchPhone}
                  onChange={(event) => setSetup({ ...setup, branchPhone: event.target.value })}
                />
              </fieldset>
              <fieldset className="grid gap-4 sm:grid-cols-2">
                <legend className="mb-3 font-semibold">{t("fields.warehouseGroup")}</legend>
                <TextField
                  id="warehouseName"
                  label={t("fields.warehouseName")}
                  required
                  value={setup.warehouseName}
                  error={errors.warehouseName}
                  onChange={(event) => setSetup({ ...setup, warehouseName: event.target.value })}
                />
                <TextField
                  id="warehouseCode"
                  label={t("fields.warehouseCode")}
                  required
                  value={setup.warehouseCode}
                  error={errors.warehouseCode}
                  onChange={(event) => setSetup({ ...setup, warehouseCode: event.target.value.toUpperCase() })}
                />
              </fieldset>
              {template ? (
                <div className="rounded-2xl bg-canvas p-4 text-sm">
                  <p className="font-semibold">{t("templateTitle", { type: typeName(type) })}</p>
                  {template.configuration.categories.length ? (
                    <p className="mt-1 text-muted">
                      {t("templateCategories")}: {template.configuration.categories.slice(0, 8).join(", ")}
                    </p>
                  ) : null}
                  {template.configuration.units.length ? (
                    <p className="mt-1 text-muted">
                      {t("templateUnits")}: {template.configuration.units.map((unit) => unit.name).join(", ")}
                    </p>
                  ) : null}
                  {template.configuration.tracking.batch ||
                  template.configuration.tracking.expiry ||
                  template.configuration.tracking.serial ? (
                    <p className="mt-1 text-muted">
                      {t("templateTracking")}:{" "}
                      {(["batch", "expiry", "serial"] as const)
                        .filter((key) => template.configuration.tracking[key])
                        .map((key) => t(`tracking.${key}`))
                        .join(", ")}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {current === "plan" ? (
            <div className="mt-6">
              {plans.isLoading ? (
                <div className="grid gap-4 md:grid-cols-3">
                  {Array.from({ length: 3 }, (_, index) => (
                    <Skeleton key={index} className="h-64 rounded-2xl" />
                  ))}
                </div>
              ) : plans.isError ? (
                <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">{t("plan.unavailable")}</p>
              ) : (
                <div role="radiogroup" aria-label={t("headings.plan")} className="grid gap-4 md:grid-cols-3">
                  {(plans.data ?? []).map((plan) => (
                    <PlanCard
                      key={plan.code}
                      plan={plan}
                      selected={plan.code === chosenPlan?.code}
                      onSelect={() => setPlanCode(plan.code)}
                    />
                  ))}
                </div>
              )}
              <p className="mt-4 text-sm text-muted">{t("plan.changeLater")}</p>
            </div>
          ) : null}

          {current === "finish" ? (
            <div className="mt-6 grid gap-4 lg:grid-cols-2">
              <dl className="divide-y divide-line rounded-2xl border border-line">
                <SummaryRow label={t("fields.type")} value={typeName(type)} />
                <SummaryRow label={t("fields.name")} value={details.name} />
                {details.phone ? <SummaryRow label={t("fields.phone")} value={details.phone} /> : null}
                {details.email ? <SummaryRow label={t("fields.email")} value={details.email} /> : null}
                <SummaryRow label={t("fields.currency")} value={details.currency} />
                <SummaryRow label={t("fields.timezone")} value={details.timezone.replace("_", " ")} />
              </dl>
              <dl className="divide-y divide-line rounded-2xl border border-line">
                <SummaryRow label={t("fields.branchName")} value={`${setup.branchName} (${setup.branchCode})`} />
                <SummaryRow
                  label={t("fields.warehouseName")}
                  value={`${setup.warehouseName} (${setup.warehouseCode})`}
                />
                <SummaryRow label={t("fields.plan")} value={chosenPlan?.name ?? "—"} />
                <SummaryRow label={t("fields.modules")} value={modules.map((key) => t(`modules.${key}`)).join(", ")} />
              </dl>
              {submitError ? (
                <p role="alert" className="text-sm text-red-700 lg:col-span-2">
                  {submitError}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="mt-8 flex items-center justify-between gap-3 border-t border-line pt-6">
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={step === 0 || create.isPending}
              onClick={() => setStep((value) => Math.max(0, value - 1))}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {t("back")}
            </Button>
            {current === "finish" ? (
              <Button type="button" size="lg" onClick={finish} disabled={create.isPending}>
                {create.isPending ? t("creating") : t("finish")}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            ) : (
              <Button
                type="button"
                size="lg"
                onClick={() => void goNext()}
                disabled={checkingName || (current === "plan" && !chosenPlan && plans.isLoading)}
              >
                {t("next")}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
