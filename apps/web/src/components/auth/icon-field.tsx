"use client";

import type { LucideIcon } from "lucide-react";
import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A boxed field with an icon and a small label above the value, as on the
 * sign-in screens. Passwords get a show/hide button.
 */
export function IconField({
  id,
  label,
  icon: Icon,
  type = "text",
  className,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "id"> & { id: string; label: string; icon: LucideIcon }) {
  const t = useTranslations("authLayout");
  const [visible, setVisible] = React.useState(false);
  const isPassword = type === "password";
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-xl border border-line bg-paper px-3.5 py-2 transition focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20",
        className,
      )}
    >
      <Icon className="h-5 w-5 shrink-0 text-ink/70" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-xs font-medium text-muted">
          {label}
        </label>
        <input
          id={id}
          name={id}
          type={isPassword && visible ? "text" : type}
          className="w-full bg-transparent text-[15px] font-medium text-ink placeholder:font-normal placeholder:text-muted/70 focus:outline-none"
          {...props}
        />
      </div>
      {isPassword ? (
        <button
          type="button"
          onClick={() => setVisible((value) => !value)}
          aria-label={visible ? t("hidePassword") : t("showPassword")}
          aria-pressed={visible}
          className="rounded-lg p-1 text-ink/70 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {visible ? <Eye className="h-5 w-5" aria-hidden="true" /> : <EyeOff className="h-5 w-5" aria-hidden="true" />}
        </button>
      ) : null}
    </div>
  );
}
