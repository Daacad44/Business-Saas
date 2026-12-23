"use client";

import type { TrackingMethod } from "@daljir/types";
import { useTranslations } from "next-intl";
import type { UseFormRegisterReturn } from "react-hook-form";
import { TextareaField, TextField } from "@/components/ui/form-field";

/**
 * Batch number / expiry, or serial numbers, for one form line. Renders
 * nothing for products that are not tracked.
 */
export function TrackingInputs({
  method,
  incoming,
  batchNumber,
  expiryDate,
  serials,
  className,
}: {
  method: TrackingMethod | undefined;
  /** Stock coming in (receipt) rather than going out. */
  incoming: boolean;
  batchNumber: UseFormRegisterReturn;
  expiryDate: UseFormRegisterReturn;
  serials: UseFormRegisterReturn;
  className?: string;
}) {
  const t = useTranslations("tracking");
  if (method === "BATCH") {
    return (
      <div className={`grid gap-3 sm:grid-cols-2 ${className ?? ""}`}>
        <TextField
          label={t("batchNumber")}
          required={incoming}
          description={incoming ? undefined : t("batchOutHint")}
          {...batchNumber}
        />
        {incoming ? <TextField label={t("expiryDate")} type="date" {...expiryDate} /> : null}
      </div>
    );
  }
  if (method === "SERIAL") {
    return (
      <TextareaField
        label={t("serials")}
        required
        rows={3}
        description={t("serialsHint")}
        wrapperClassName={className}
        className="font-mono text-xs"
        {...serials}
      />
    );
  }
  return null;
}
