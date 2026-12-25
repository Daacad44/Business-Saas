import { formatDateInTimezone } from "@daljir/automation";
import { dayStart } from "../../reports/lib/date-range.js";

const DAY = 86_400_000;

export type Periods = {
  timeZone: string;
  now: Date;
  /** First local day of the period, YYYY-MM-DD. */
  firstDay: string;
  days: number;
  current: { start: Date; end: Date };
  /** The same length of time just before, so a half-finished day compares fairly. */
  previous: { start: Date; end: Date };
  /** Local days of the current period, oldest first. */
  dayKeys: string[];
};

/** The last `days` local days (today included) and the equal stretch before them. */
export function periods(days: number, timeZone: string, now = new Date()): Periods {
  const todayStart = dayStart(now, timeZone);
  const start = dayStart(new Date(todayStart.getTime() - (days - 1) * DAY + DAY / 2), timeZone);
  const previousStart = dayStart(new Date(start.getTime() - days * DAY + DAY / 2), timeZone);
  const previousEnd = new Date(previousStart.getTime() + (now.getTime() - start.getTime()));
  const dayKeys = Array.from({ length: days }, (_, index) =>
    formatDateInTimezone(new Date(start.getTime() + index * DAY + DAY / 2), timeZone),
  );
  return {
    timeZone,
    now,
    firstDay: dayKeys[0]!,
    days,
    current: { start, end: now },
    previous: { start: previousStart, end: previousEnd },
    dayKeys,
  };
}

/** Spread bucket rows (instant of a local day start) over every day of the period, zero where nothing happened. */
export function fillDays<T>(
  window: Periods,
  rows: T[],
  bucketOf: (row: T) => Date,
  valueOf: (row: T) => number,
): number[] {
  const byDay = new Map<string, number>();
  for (const row of rows) {
    const key = formatDateInTimezone(bucketOf(row), window.timeZone);
    byDay.set(key, (byDay.get(key) ?? 0) + valueOf(row));
  }
  return window.dayKeys.map((key) => Math.round((byDay.get(key) ?? 0) * 100) / 100);
}
