import { Prisma } from "@daljir/database";
import type { InsightHighlight, PeriodFigures, ProductMover, SalesInsights } from "@daljir/types";
import { prisma } from "../../../lib/prisma.js";
import type { TenantContext } from "../../../types/express.js";
import { resolveBusinessTimezone } from "../../customers/timezone.js";
import { dayStart } from "../../reports/lib/date-range.js";
import { periodTotals, profitByProductRows } from "../../reports/lib/raw.js";

const DAY = 86_400_000;
const dec = (value: Prisma.Decimal | number | string | null | undefined) => new Prisma.Decimal(value ?? 0);
const money = (value: Prisma.Decimal) => value.toFixed(2);

function percentChange(current: Prisma.Decimal, previous: Prisma.Decimal) {
  if (previous.isZero()) return null;
  return current.minus(previous).dividedBy(previous.abs()).times(100).toFixed(1);
}

async function figures(
  businessId: string,
  start: Date,
  end: Date,
  branchIds: string[] | undefined,
): Promise<PeriodFigures> {
  const totals = await periodTotals({ businessId, start, end, branchIds });
  const transactions = Number(totals.transaction_count);
  const revenue = dec(totals.sales_total);
  const net = revenue.minus(dec(totals.returns_total));
  return {
    start: start.toISOString(),
    end: end.toISOString(),
    revenue: money(revenue),
    returns: money(dec(totals.returns_total)),
    netRevenue: money(net),
    grossProfit: money(dec(totals.gross_profit)),
    transactions,
    averageBasket: transactions ? money(revenue.dividedBy(transactions)) : "0.00",
  };
}

/**
 * The last `days` days against the `days` before: totals, products rising
 * and falling, and when people buy. Uses the same definitions as the sales
 * and profit reports (and the caller's branch limits), so figures agree.
 */
export async function salesInsights(tenant: TenantContext, days: number): Promise<SalesInsights> {
  const businessId = tenant.businessId;
  const branchIds = tenant.scope?.branchIds;
  const timeZone = await resolveBusinessTimezone(businessId);
  const now = new Date();
  const todayStart = dayStart(now, timeZone);
  const currentStart = dayStart(new Date(todayStart.getTime() - (days - 1) * DAY + DAY / 2), timeZone);
  const previousStart = dayStart(new Date(currentStart.getTime() - days * DAY + DAY / 2), timeZone);
  // The same length of time in both periods, so a half-finished day compares fairly.
  const previousEnd = new Date(previousStart.getTime() + (now.getTime() - currentStart.getTime()));

  const [current, previous, currentProducts, previousProducts] = await Promise.all([
    figures(businessId, currentStart, now, branchIds),
    figures(businessId, previousStart, previousEnd, branchIds),
    profitByProductRows({ businessId, start: currentStart, end: now, branchIds, skip: 0, take: 500 }),
    profitByProductRows({ businessId, start: previousStart, end: previousEnd, branchIds, skip: 0, take: 500 }),
  ]);

  const before = new Map(previousProducts.map((row) => [row.product_id, row]));
  const names = new Map([...currentProducts, ...previousProducts].map((row) => [row.product_id, row.product_name]));
  const ids = new Set([...currentProducts.map((row) => row.product_id), ...before.keys()]);
  const movers: ProductMover[] = [...ids].map((id) => {
    const now = dec(currentProducts.find((row) => row.product_id === id)?.revenue);
    const then = dec(before.get(id)?.revenue);
    return {
      productId: id,
      name: names.get(id) ?? "",
      current: money(now),
      previous: money(then),
      change: money(now.minus(then)),
      changePercent: percentChange(now, then),
    };
  });
  const rising = movers
    .filter((row) => Number(row.change) > 0)
    .sort((a, b) => Number(b.change) - Number(a.change))
    .slice(0, 5);
  const falling = movers
    .filter((row) => Number(row.change) < 0)
    .sort((a, b) => Number(a.change) - Number(b.change))
    .slice(0, 5);

  const shape = await prisma.$queryRaw<Array<{ weekday: number; hour: number; total: Prisma.Decimal }>>`
    SELECT EXTRACT(ISODOW FROM (s."sold_at" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone}))::int - 1 AS weekday,
      EXTRACT(HOUR FROM (s."sold_at" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone}))::int AS hour,
      SUM(s."total_amount") AS total
    FROM "sales" s
    WHERE s."tenant_id" = ${businessId}::uuid AND s."status" = 'COMPLETED'
      AND s."sold_at" >= ${currentStart} AND s."sold_at" < ${now}
      ${branchIds ? Prisma.sql`AND s."branch_id" = ANY(${branchIds}::uuid[])` : Prisma.empty}
    GROUP BY weekday, hour`;
  const byWeekday = Array.from({ length: 7 }, () => new Prisma.Decimal(0));
  const byHour = Array.from({ length: 24 }, () => new Prisma.Decimal(0));
  for (const row of shape) {
    byWeekday[row.weekday] = byWeekday[row.weekday]!.plus(row.total);
    byHour[row.hour] = byHour[row.hour]!.plus(row.total);
  }

  const changePercent = {
    netRevenue: percentChange(dec(current.netRevenue), dec(previous.netRevenue)),
    grossProfit: percentChange(dec(current.grossProfit), dec(previous.grossProfit)),
    transactions: percentChange(dec(current.transactions), dec(previous.transactions)),
    averageBasket: percentChange(dec(current.averageBasket), dec(previous.averageBasket)),
  };

  const highlights: InsightHighlight[] = [];
  if (current.transactions === 0) {
    highlights.push({ key: "noSales", tone: "neutral", params: { days } });
  } else {
    const change = changePercent.netRevenue;
    if (change !== null && Math.abs(Number(change)) >= 5) {
      highlights.push({
        key: Number(change) > 0 ? "revenueUp" : "revenueDown",
        tone: Number(change) > 0 ? "good" : "bad",
        params: { percent: Math.abs(Number(change)).toFixed(1), days },
      });
    }
    const margin = dec(current.netRevenue).isZero()
      ? null
      : dec(current.grossProfit).dividedBy(dec(current.netRevenue)).times(100);
    if (margin)
      highlights.push({
        key: "margin",
        tone: margin.gte(20) ? "good" : "neutral",
        params: { percent: margin.toFixed(1) },
      });
    if (rising[0])
      highlights.push({ key: "topRiser", tone: "good", params: { name: rising[0].name, amount: rising[0].change } });
    if (falling[0])
      highlights.push({
        key: "topFaller",
        tone: "bad",
        params: { name: falling[0].name, amount: falling[0].change.replace("-", "") },
      });
    const busiestHour = byHour.reduce((best, value, hour) => (value.gt(byHour[best]!) ? hour : best), 0);
    if (byHour[busiestHour]!.gt(0))
      highlights.push({ key: "busiestHour", tone: "neutral", params: { hour: busiestHour } });
    const busiestDay = byWeekday.reduce((best, value, day) => (value.gt(byWeekday[best]!) ? day : best), 0);
    if (days >= 7 && byWeekday[busiestDay]!.gt(0))
      highlights.push({ key: "busiestDay", tone: "neutral", params: { weekday: busiestDay } });
  }

  return {
    days,
    current,
    previous,
    changePercent,
    rising,
    falling,
    byWeekday: byWeekday.map(money),
    byHour: byHour.map(money),
    highlights,
  };
}
