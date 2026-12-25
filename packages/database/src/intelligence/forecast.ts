/**
 * Demand forecasting that a shopkeeper can check by hand: a recent average
 * (newer days count more) shaped by the day of the week. No black box: the
 * result carries its inputs, and confidence says how much history it had.
 */

export type DemandForecast = {
  /** Expected units per day, averaged over the horizon. */
  dailyAverage: number;
  /** Expected units on each of the next `horizon` days. */
  daily: number[];
  total: number;
  /** Day-to-day spread of recent sales, in units. */
  dailyStdDev: number;
  /** Factor for Monday…Sunday (1 = an average day). */
  weekdayFactors: number[];
  activeDays: number;
  confidence: "high" | "medium" | "low";
};

const HALF_LIFE_DAYS = 14;

/**
 * `history[i]` is units sold on day i, oldest first; the last element is
 * yesterday. `firstWeekday` is the weekday of history[0] (0 = Monday).
 */
export function forecastDemand(history: number[], firstWeekday: number, horizon = 14): DemandForecast {
  const n = history.length;
  const activeDays = history.filter((value) => value > 0).length;
  if (n === 0 || activeDays === 0) {
    return {
      dailyAverage: 0,
      daily: Array.from({ length: horizon }, () => 0),
      total: 0,
      dailyStdDev: 0,
      weekdayFactors: [1, 1, 1, 1, 1, 1, 1],
      activeDays: 0,
      confidence: "low",
    };
  }

  // Weekday shape, shrunk towards "flat" when there is little history.
  const mean = history.reduce((sum, value) => sum + value, 0) / n;
  const sums = [0, 0, 0, 0, 0, 0, 0];
  const counts = [0, 0, 0, 0, 0, 0, 0];
  history.forEach((value, index) => {
    const weekday = (firstWeekday + index) % 7;
    sums[weekday]! += value;
    counts[weekday]! += 1;
  });
  const trust = Math.min(1, activeDays / 21);
  const weekdayFactors = sums.map((sum, weekday) => {
    const raw = counts[weekday] ? sum / counts[weekday]! / mean : 1;
    const clamped = Math.min(3, Math.max(0.3, raw));
    return 1 + (clamped - 1) * trust;
  });

  // Recent level with the weekday shape taken out, newer days weighted more.
  const recent = Math.min(n, 28);
  let weighted = 0;
  let weights = 0;
  for (let i = n - recent; i < n; i += 1) {
    const age = n - 1 - i;
    const weight = 0.5 ** (age / HALF_LIFE_DAYS);
    const weekday = (firstWeekday + i) % 7;
    weighted += (history[i]! / weekdayFactors[weekday]!) * weight;
    weights += weight;
  }
  const level = weights ? weighted / weights : 0;

  const daily = Array.from({ length: horizon }, (_, step) => {
    const weekday = (firstWeekday + n + step) % 7;
    return round(level * weekdayFactors[weekday]!);
  });
  const total = round(daily.reduce((sum, value) => sum + value, 0));

  const residuals = history.slice(n - recent).map((value, offset) => {
    const weekday = (firstWeekday + n - recent + offset) % 7;
    return value - level * weekdayFactors[weekday]!;
  });
  const variance = residuals.reduce((sum, value) => sum + value * value, 0) / Math.max(1, residuals.length - 1);
  const dailyStdDev = round(Math.sqrt(variance));
  const variation = level > 0 ? dailyStdDev / level : Infinity;

  return {
    dailyAverage: round(total / horizon),
    daily,
    total,
    dailyStdDev,
    weekdayFactors: weekdayFactors.map(round),
    activeDays,
    confidence: activeDays >= 20 && variation < 1 ? "high" : activeDays >= 8 ? "medium" : "low",
  };
}

export type ReorderAdvice = {
  daysOfCover: number | null;
  reorderPoint: number;
  safetyStock: number;
  suggestedQuantity: number;
  risk: "OUT" | "HIGH" | "MEDIUM" | "OK";
};

/** Service level 95%: one stock-out in twenty lead times. */
const Z_95 = 1.65;

/**
 * Reorder point = demand during the lead time + safety stock. Order enough
 * to cover the lead time plus `coverDays`, less what is on hand and already
 * on order.
 */
export function reorderAdvice(args: {
  available: number;
  onOrder: number;
  dailyDemand: number;
  dailyStdDev: number;
  leadTimeDays: number;
  coverDays: number;
  minimum?: number | null;
}): ReorderAdvice {
  const { available, onOrder, dailyDemand, dailyStdDev, leadTimeDays, coverDays } = args;
  const safetyStock = round(Z_95 * dailyStdDev * Math.sqrt(leadTimeDays));
  const reorderPoint = Math.max(round(dailyDemand * leadTimeDays + safetyStock), args.minimum ?? 0);
  const target = dailyDemand * (leadTimeDays + coverDays) + safetyStock;
  const position = available + onOrder;
  const suggestedQuantity =
    position <= reorderPoint ? Math.max(0, Math.ceil(Math.max(target, reorderPoint) - position)) : 0;
  const daysOfCover = dailyDemand > 0 ? round(Math.max(0, available) / dailyDemand) : null;
  const risk =
    available <= 0 && (dailyDemand > 0 || (args.minimum ?? 0) > 0)
      ? "OUT"
      : daysOfCover !== null && daysOfCover < leadTimeDays
        ? "HIGH"
        : position <= reorderPoint
          ? "MEDIUM"
          : "OK";
  return { daysOfCover, reorderPoint, safetyStock, suggestedQuantity, risk };
}

/** Median and scaled median absolute deviation: a spread that a few odd days do not distort. */
export function robustStats(values: number[]) {
  if (values.length === 0) return { median: 0, mad: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const median = middle(sorted);
  const deviations = sorted.map((value) => Math.abs(value - median)).sort((a, b) => a - b);
  return { median, mad: 1.4826 * middle(deviations) };
}

function middle(sorted: number[]) {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}
