import type { LucideIcon } from "lucide-react";
import { ArrowDown, ArrowUp } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

export interface StatCardDelta {
  value: string;
  direction: "up" | "down" | "neutral";
}

export type StatTone = "blue" | "sky" | "violet" | "green" | "amber" | "rose" | "slate";

const TONES: Record<StatTone, { tile: string; stroke: string; fill: string }> = {
  blue: { tile: "bg-blue-50 text-brand", stroke: "#0757f8", fill: "#0757f8" },
  sky: { tile: "bg-sky-50 text-sky-600", stroke: "#0284c7", fill: "#0ea5e9" },
  violet: { tile: "bg-violet-50 text-violet-600", stroke: "#7c3aed", fill: "#8b5cf6" },
  green: { tile: "bg-emerald-50 text-emerald-600", stroke: "#059669", fill: "#10b981" },
  amber: { tile: "bg-amber-50 text-amber-600", stroke: "#d97706", fill: "#f59e0b" },
  rose: { tile: "bg-rose-50 text-rose-600", stroke: "#e11d48", fill: "#f43f5e" },
  slate: { tile: "bg-slate-100 text-slate-600", stroke: "#475569", fill: "#64748b" },
};

export interface StatCardProps {
  label: string;
  value: React.ReactNode;
  delta?: StatCardDelta;
  icon?: LucideIcon;
  tone?: StatTone;
  /** Daily values for the soft trend line along the bottom of the card. */
  series?: number[];
  /** For delta colours where a rise is bad (debts, expenses, returns). */
  invertDelta?: boolean;
  className?: string;
}

const DECORATION = [2, 2.6, 3, 2.6, 2, 2.6, 3, 2.6, 2];

/** A smooth area under the series, drawn to fill the card's width. */
function Trend({ series, tone, decorative }: { series: number[]; tone: StatTone; decorative?: boolean }) {
  const id = React.useId();
  if (series.length < 2) return null;
  const width = 200;
  const height = 40;
  const max = Math.max(...series);
  const min = Math.min(...series);
  const span = max - min || 1;
  const points = series.map((value, index) => [
    (index / (series.length - 1)) * width,
    height - 4 - ((value - min) / span) * (height - 10),
  ]);
  let line = `M${points[0]![0]},${points[0]![1]}`;
  for (let index = 1; index < points.length; index += 1) {
    const [x0, y0] = points[index - 1]!;
    const [x1, y1] = points[index]!;
    const mid = (x0 + x1) / 2;
    line += ` C${mid},${y0} ${mid},${y1} ${x1},${y1}`;
  }
  const colors = TONES[tone];
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-10 w-full"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={colors.fill} stopOpacity={decorative ? 0.12 : 0.22} />
          <stop offset="100%" stopColor={colors.fill} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${width},${height} L0,${height} Z`} fill={`url(#${id})`} />
      <path
        d={line}
        fill="none"
        stroke={colors.stroke}
        strokeOpacity={decorative ? 0.25 : 0.55}
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function StatCard({
  label,
  value,
  delta,
  icon: Icon,
  tone = "blue",
  series,
  invertDelta,
  className,
}: StatCardProps) {
  const good = delta && delta.direction !== "neutral" && (delta.direction === "up") !== Boolean(invertDelta);
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-2xl border border-line/80 bg-paper p-3 shadow-[var(--shadow-card)] sm:p-4 sm:pb-12",
        className,
      )}
    >
      <div className="flex items-start gap-2.5 sm:gap-3">
        {Icon ? (
          <div
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl sm:h-11 sm:w-11",
              TONES[tone].tile,
            )}
          >
            <Icon className="h-[18px] w-[18px] sm:h-5 sm:w-5" aria-hidden="true" />
          </div>
        ) : null}
        <div className="min-w-0">
          <p className="line-clamp-2 text-xs font-medium leading-tight text-muted sm:text-[13px]">{label}</p>
          <div className="mt-1 truncate font-display text-lg font-bold tracking-tight text-ink sm:text-2xl">
            {value}
          </div>
        </div>
      </div>
      {delta ? (
        <p
          className={cn(
            "relative z-10 mt-2 inline-flex items-center sm:mt-3 gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold",
            delta.direction === "neutral" && "bg-slate-100 text-muted",
            delta.direction !== "neutral" && good && "bg-emerald-50 text-emerald-700",
            delta.direction !== "neutral" && !good && "bg-red-50 text-red-700",
          )}
        >
          {delta.direction === "up" ? <ArrowUp className="h-3 w-3" aria-hidden="true" /> : null}
          {delta.direction === "down" ? <ArrowDown className="h-3 w-3" aria-hidden="true" /> : null}
          {delta.value}
        </p>
      ) : null}
      {/* Without daily figures the wave is only decoration: a calm, even curve, not a made-up trend. */}
      {/* Phones show the figure and change only; the wave needs room. */}
      <div className="hidden sm:block">
        <Trend series={series ?? DECORATION} tone={tone} decorative={!series} />
      </div>
    </div>
  );
}
