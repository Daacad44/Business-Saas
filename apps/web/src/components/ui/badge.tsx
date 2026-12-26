import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold whitespace-nowrap",
  {
    variants: {
      variant: {
        neutral: "bg-slate-100 text-slate-700",
        success: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15",
        warning: "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20",
        danger: "bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15",
        info: "bg-blue-50 text-brand-dark ring-1 ring-inset ring-brand/15",
        violet: "bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-600/15",
        brand: "bg-navy text-paper",
        orange: "bg-orange-100 text-orange-800",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

export type BadgeProps = React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>;

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
