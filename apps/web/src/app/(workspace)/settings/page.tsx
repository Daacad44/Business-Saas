"use client";

import { MODULE_KEYS } from "@daljir/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, FieldError, Input, Label } from "@/components/ui/form";
import { api, ApiError } from "@/lib/api";
import { getCurrentBusiness } from "@/lib/business";
import { SelectField } from "@/components/ui/form-field";
import { CurrencyCard } from "@/features/currency/components/currency-card";
import { useHasPermission } from "@/lib/permissions";

const OPTIONAL_FIELDS = ["legalName", "taxNumber", "address", "logoUrl"] as const;

export default function SettingsPage() {
  const t = useTranslations("settings");
  const queryClient = useQueryClient();
  const canSettings = useHasPermission("settings.manage");
  const canPos = useHasPermission("pos.manage");
  const canCurrency = canSettings || canPos;
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  const business = useQuery({
    queryKey: ["business"],
    queryFn: getCurrentBusiness,
  });

  const mutation = useMutation({
    mutationFn: async (formData: FormData) => {
      await api("/businesses/current", {
        method: "PATCH",
        body: JSON.stringify({
          name: String(formData.get("name")),
          currency: String(formData.get("currency")),
          timezone: String(formData.get("timezone")),
          country: String(formData.get("country")),
          financialYearStartMonth: Number(formData.get("financialYearStartMonth")),
          ...Object.fromEntries(
            OPTIONAL_FIELDS.map((field) => [field, String(formData.get(field) ?? "").trim() || null]),
          ),
        }),
      });
      const valuationMethod = String(formData.get("inventoryValuationMethod") || "");
      await api("/businesses/current/settings", {
        method: "PATCH",
        body: JSON.stringify({
          // Sent only when changed: the API refuses a change after the first stock movement.
          ...(valuationMethod && valuationMethod !== business.data?.settings?.inventoryValuationMethod
            ? { inventoryValuationMethod: valuationMethod }
            : {}),
          lowStockAlerts: formData.get("lowStockAlerts") === "on",
          enabledModules: MODULE_KEYS.filter((key) => formData.get(`module.${key}`) === "on"),
          quietHoursStart: String(formData.get("quietHoursStart") || "") || null,
          quietHoursEnd: String(formData.get("quietHoursEnd") || "") || null,
        }),
      });
    },
    onSuccess: async () => {
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["business"] });
      await queryClient.invalidateQueries({ queryKey: ["session"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Save failed"),
  });

  if (business.isLoading) {
    return <p className="text-muted">…</p>;
  }

  return (
    <div>
      <h1 className="page-title">{t("title")}</h1>
      <Card className="mt-6 max-w-xl">
        <form
          action={(formData) => {
            setError(undefined);
            setSaved(false);
            mutation.mutate(formData);
          }}
          className="space-y-4"
        >
          <div>
            <Label htmlFor="name">{t("name")}</Label>
            <Input id="name" name="name" defaultValue={business.data?.name} required />
          </div>
          <div>
            <Label htmlFor="currency">{t("currency")}</Label>
            <Input id="currency" name="currency" defaultValue={business.data?.currency} maxLength={3} />
          </div>
          <div>
            <Label htmlFor="timezone">{t("timezone")}</Label>
            <Input id="timezone" name="timezone" defaultValue={business.data?.timezone} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {OPTIONAL_FIELDS.map((field) => (
              <div key={field}>
                <Label htmlFor={field}>{t(field)}</Label>
                <Input id={field} name={field} defaultValue={business.data?.[field] ?? ""} />
              </div>
            ))}
            <div>
              <Label htmlFor="country">{t("country")}</Label>
              <Input
                id="country"
                name="country"
                defaultValue={business.data?.country}
                minLength={2}
                maxLength={2}
                required
              />
            </div>
            <div>
              <Label htmlFor="financialYearStartMonth">{t("financialYearStartMonth")}</Label>
              <Input
                id="financialYearStartMonth"
                name="financialYearStartMonth"
                type="number"
                min={1}
                max={12}
                defaultValue={business.data?.financialYearStartMonth}
                required
              />
            </div>
          </div>
          <fieldset>
            <legend className="text-sm font-medium">{t("modules")}</legend>
            <p className="text-xs text-muted">{t("modulesBody")}</p>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {MODULE_KEYS.map((key) => (
                <label key={key} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name={`module.${key}`}
                    defaultChecked={business.data?.settings?.enabledModules.includes(key) ?? true}
                  />
                  {t(`module.${key}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <SelectField
            label={t("valuationMethod")}
            name="inventoryValuationMethod"
            description={t("valuationBody")}
            defaultValue={business.data?.settings?.inventoryValuationMethod ?? "WEIGHTED_AVERAGE"}
          >
            <option value="WEIGHTED_AVERAGE">{t("valuationAverage")}</option>
            <option value="FIFO">{t("valuationFifo")}</option>
          </SelectField>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="lowStockAlerts"
              defaultChecked={business.data?.settings?.lowStockAlerts ?? true}
            />
            {t("lowStock")}
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="quietHoursStart">{t("quietStart")}</Label>
              <Input
                id="quietHoursStart"
                name="quietHoursStart"
                placeholder="22:00"
                defaultValue={business.data?.settings?.quietHoursStart ?? ""}
              />
            </div>
            <div>
              <Label htmlFor="quietHoursEnd">{t("quietEnd")}</Label>
              <Input
                id="quietHoursEnd"
                name="quietHoursEnd"
                placeholder="07:00"
                defaultValue={business.data?.settings?.quietHoursEnd ?? ""}
              />
            </div>
          </div>
          <FieldError message={error} />
          {saved ? <p className="text-sm text-brand">{t("saved")}</p> : null}
          <Button type="submit" disabled={mutation.isPending}>
            {t("save")}
          </Button>
        </form>
      </Card>
      {canCurrency ? <CurrencyCard /> : null}
    </div>
  );
}
