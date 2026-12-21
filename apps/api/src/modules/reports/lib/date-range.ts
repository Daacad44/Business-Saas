import { formatDateInTimezone, startOfDayInTimezone } from "@daljir/automation";

const DAY_MS = 24 * 60 * 60 * 1000;

export type GroupBy = "day" | "week" | "month";

export type DateRange = {
  /** Inclusive lower bound. */
  start: Date;
  /**
   * Exclusive upper bound used internally for all `gte`/`lt` filters.
   * This is NOT the same as the caller-facing `endDate` query parameter —
   * see `resolveRange()`, which converts a caller-supplied *inclusive*
   * `endDate` into this exclusive `end` by adding 1ms. From the API
   * consumer's point of view, `startDate` and `endDate` are BOTH
   * inclusive: a row occurring at exactly `endDate` is included.
   */
  end: Date;
};

/** Converts an inclusive instant into the exclusive upper bound used by [start, end) range filters. */
export function exclusiveUpperBound(date: Date): Date {
  return new Date(date.getTime() + 1);
}

/** Midnight, in the business timezone, `days` calendar days before the day containing `date`. */
function dayStartBefore(date: Date, days: number, timeZone: string): Date {
  // Aim for midday so a daylight-saving shift cannot land on the wrong day.
  const midday = startOfDayInTimezone(date, timeZone).getTime() + DAY_MS / 2;
  return startOfDayInTimezone(new Date(midday - days * DAY_MS), timeZone);
}

export { startOfDayInTimezone as dayStart };

/** Monday-anchored week start in the business timezone. */
export function weekStart(date: Date, timeZone: string): Date {
  const weekday = new Date(`${formatDateInTimezone(date, timeZone)}T00:00:00Z`).getUTCDay();
  return dayStartBefore(date, (weekday + 6) % 7, timeZone);
}

export function monthStart(date: Date, timeZone: string): Date {
  const dayOfMonth = Number(formatDateInTimezone(date, timeZone).slice(8, 10));
  return dayStartBefore(date, dayOfMonth - 1, timeZone);
}

/**
 * Resolves a caller-supplied, BOTH-BOUNDS-INCLUSIVE `[startDate, endDate]`
 * window into the internal exclusive-end `{ start, end }` used for
 * `gte`/`lt` filters. When either bound is omitted, defaults to the last
 * `defaultDays` days ending "now" (also inclusive of "now").
 */
export function resolveRange(
  startDate: Date | undefined,
  endDate: Date | undefined,
  defaultDays: number,
): DateRange {
  const inclusiveEnd = endDate ?? new Date();
  const end = exclusiveUpperBound(inclusiveEnd);
  const start = startDate ?? new Date(inclusiveEnd.getTime() - defaultDays * DAY_MS);
  return { start, end };
}

export function daysBetween(from: Date, to: Date): number {
  return Math.floor((to.getTime() - from.getTime()) / DAY_MS);
}
