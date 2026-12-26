"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export type AreaSeries = { key: string; label: string; color: string; values: number[] };

function smooth(points: Array<[number, number]>) {
  if (!points.length) return "";
  let path = `M${points[0]![0]},${points[0]![1]}`;
  for (let index = 1; index < points.length; index += 1) {
    const [x0, y0] = points[index - 1]!;
    const [x1, y1] = points[index]!;
    const mid = (x0 + x1) / 2;
    path += ` C${mid},${y0} ${mid},${y1} ${x1},${y1}`;
  }
  return path;
}

function niceMax(value: number) {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate * magnitude >= value / 1)! * magnitude;
  return step;
}

/**
 * A smooth area chart with one or more series, a y-axis in the caller's
 * format and a hover/keyboard tooltip. A table with the same figures is
 * rendered for screen readers.
 */
export function AreaChart({
  labels,
  series,
  formatValue,
  formatAxis = formatValue,
  formatLabel = (label) => label,
  tickEvery,
  height = 260,
  title,
}: {
  labels: string[];
  series: AreaSeries[];
  formatValue: (value: number) => string;
  formatAxis?: (value: number) => string;
  formatLabel?: (label: string) => string;
  tickEvery?: number;
  height?: number;
  title: string;
}) {
  const id = React.useId();
  const [hover, setHover] = React.useState<number | null>(null);
  const width = 720;
  const pad = { top: 12, right: 12, bottom: 28, left: 56 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(0, ...series.flatMap((row) => row.values)));
  const x = (index: number) => pad.left + (labels.length <= 1 ? innerW / 2 : (index / (labels.length - 1)) * innerW);
  const y = (value: number) => pad.top + innerH - (Math.max(0, value) / max) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ratio * max);
  const every = tickEvery ?? Math.max(1, Math.ceil(labels.length / 8));

  function pick(event: React.MouseEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * width;
    const index = Math.round(((px - pad.left) / innerW) * (labels.length - 1));
    setHover(Math.min(labels.length - 1, Math.max(0, index)));
  }

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-label={title}
        onMouseMove={pick}
        onMouseLeave={() => setHover(null)}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") setHover((index) => Math.min(labels.length - 1, (index ?? -1) + 1));
          if (event.key === "ArrowLeft") setHover((index) => Math.max(0, (index ?? labels.length) - 1));
        }}
        onBlur={() => setHover(null)}
      >
        <defs>
          {series.map((row) => (
            <linearGradient key={row.key} id={`${id}-${row.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={row.color} stopOpacity="0.28" />
              <stop offset="100%" stopColor={row.color} stopOpacity="0.02" />
            </linearGradient>
          ))}
        </defs>
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke="var(--line)"
              strokeDasharray={tick ? "3 4" : undefined}
            />
            <text
              x={pad.left - 8}
              y={y(tick)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-muted text-[11px]"
            >
              {formatAxis(tick)}
            </text>
          </g>
        ))}
        {labels.map((label, index) =>
          index % every === 0 || (index === labels.length - 1 && index % every >= every / 2) ? (
            <text key={label} x={x(index)} y={height - 8} textAnchor="middle" className="fill-muted text-[11px]">
              {formatLabel(label)}
            </text>
          ) : null,
        )}
        {series.map((row) => {
          const points = row.values.map((value, index) => [x(index), y(value)] as [number, number]);
          const line = smooth(points);
          return (
            <g key={row.key}>
              <path d={`${line} L${x(labels.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={`url(#${id}-${row.key})`} />
              <path d={line} fill="none" stroke={row.color} strokeWidth="2.5" strokeLinecap="round" />
            </g>
          );
        })}
        {hover !== null ? (
          <g>
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={pad.top}
              y2={pad.top + innerH}
              stroke="var(--ink)"
              strokeOpacity="0.35"
              strokeDasharray="3 3"
            />
            {series.map((row) => (
              <circle
                key={row.key}
                cx={x(hover)}
                cy={y(row.values[hover] ?? 0)}
                r="5"
                fill={row.color}
                stroke="white"
                strokeWidth="2"
              />
            ))}
          </g>
        ) : null}
      </svg>
      {hover !== null ? (
        <div
          className="pointer-events-none absolute top-2 z-10 -translate-x-1/2 rounded-xl bg-navy px-3 py-2 text-xs text-paper shadow-lg"
          style={{ left: `${(x(hover) / width) * 100}%` }}
        >
          <p className="font-semibold">{formatLabel(labels[hover]!)}</p>
          {series.map((row) => (
            <p key={row.key} className="mt-0.5 flex items-center gap-2 whitespace-nowrap">
              <span className="h-2 w-2 rounded-full" style={{ background: row.color }} aria-hidden="true" />
              {row.label}: {formatValue(row.values[hover] ?? 0)}
            </p>
          ))}
        </div>
      ) : null}
      {series.length > 1 ? (
        <ul className="mt-2 flex flex-wrap justify-center gap-4 text-xs text-muted">
          {series.map((row) => (
            <li key={row.key} className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: row.color }} aria-hidden="true" />
              {row.label}
            </li>
          ))}
        </ul>
      ) : null}
      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>
          {labels.map((label, index) => (
            <tr key={label}>
              <th scope="row">{formatLabel(label)}</th>
              {series.map((row) => (
                <td key={row.key}>
                  {row.label}: {formatValue(row.values[index] ?? 0)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const CHART_COLORS = ["#0757f8", "#38bdf8", "#7c3aed", "#a5b4fc", "#10b981", "#f59e0b"];

/** A ring of shares with the total in the middle and a legend with percentages. */
export function DonutChart({
  slices,
  total,
  centerLabel,
  title,
  className,
}: {
  slices: Array<{ label: string; value: number; color: string }>;
  total: string;
  centerLabel: string;
  title: string;
  className?: string;
}) {
  const sum = slices.reduce((acc, slice) => acc + slice.value, 0);
  const radius = 70;
  const stroke = 26;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return (
    <div className={cn("flex flex-col items-center gap-6 sm:flex-row", className)}>
      <svg viewBox="0 0 200 200" className="h-48 w-48 shrink-0" role="img" aria-label={title}>
        <circle cx="100" cy="100" r={radius} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        {sum > 0
          ? slices.map((slice) => {
              const length = (slice.value / sum) * circumference;
              const dash = (
                <circle
                  key={slice.label}
                  cx="100"
                  cy="100"
                  r={radius}
                  fill="none"
                  stroke={slice.color}
                  strokeWidth={stroke}
                  strokeDasharray={`${Math.max(0, length - 2)} ${circumference}`}
                  strokeDashoffset={-offset}
                  transform="rotate(-90 100 100)"
                />
              );
              offset += length;
              return dash;
            })
          : null}
        <text x="100" y="96" textAnchor="middle" className="fill-ink font-display text-[20px] font-bold">
          {total}
        </text>
        <text x="100" y="118" textAnchor="middle" className="fill-muted text-[11px]">
          {centerLabel}
        </text>
      </svg>
      <ul className="w-full space-y-2.5 text-sm">
        {slices.map((slice) => (
          <li key={slice.label} className="flex items-center gap-3">
            <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: slice.color }} aria-hidden="true" />
            <span className="flex-1 truncate text-ink">{slice.label}</span>
            <span className="font-semibold tabular-nums text-ink">
              {sum > 0 ? `${Math.round((slice.value / sum) * 100)}%` : "0%"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
