import { Prisma, type PrismaClient } from "@prisma/client";

/**
 * The morning brief: yesterday's figures and what needs attention today, in a few lines
 * a business owner can read on their phone. Built from the business's own data, in its
 * time zone. Used by the worker at 07:00 and by "send me one now".
 */

export type BriefLocale = "en" | "so";

export type BriefFigures = {
  businessName: string;
  currency: string;
  /** Yesterday, in the business's time zone (yyyy-mm-dd). */
  day: string;
  sales: { count: number; total: string; grossProfit: string };
  topProduct: { name: string; quantity: string } | null;
  lowStock: { count: number; names: string[] };
  debts: { dueToday: string; dueTodayCount: number; overdue: string; overdueCount: number };
  openFindings: number;
};

type Db = PrismaClient | Prisma.TransactionClient;

/** The business's local date for an instant, as yyyy-mm-dd. */
export function localDate(timezone: string, at: Date = new Date()): string {
  // en-CA formats as yyyy-mm-dd.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/** The hour (0 to 23) it is now in the business's time zone. */
export function localHour(timezone: string, at: Date = new Date()): number {
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(at);
  return Number(hour);
}

function previousDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

const money = (value: Prisma.Decimal | number | string | null | undefined) => new Prisma.Decimal(value ?? 0).toFixed(2);

export async function morningBriefFigures(db: Db, businessId: string, today: string): Promise<BriefFigures> {
  const business = await db.business.findUniqueOrThrow({
    where: { id: businessId },
    select: { name: true, currency: true, timezone: true },
  });
  const tz = business.timezone;
  const day = previousDay(today);
  const localDay = (column: Prisma.Sql) => Prisma.sql`((${column}) AT TIME ZONE 'UTC' AT TIME ZONE ${tz})::date`;

  const [sales] = await db.$queryRaw<
    Array<{ count: bigint; total: Prisma.Decimal | null; profit: Prisma.Decimal | null }>
  >`
    SELECT COUNT(DISTINCT s."id") AS count,
           (SELECT COALESCE(SUM(s2."total_amount"), 0) FROM "sales" s2
             WHERE s2."tenant_id" = ${businessId}::uuid AND s2."status" = 'COMPLETED'
               AND ${localDay(Prisma.sql`s2."sold_at"`)} = ${day}::date) AS total,
           COALESCE(SUM(i."total_amount" - COALESCE(i."cost_price_snapshot", 0) * i."quantity"), 0) AS profit
    FROM "sales" s
    LEFT JOIN "sale_items" i ON i."sale_id" = s."id"
    WHERE s."tenant_id" = ${businessId}::uuid AND s."status" = 'COMPLETED'
      AND ${localDay(Prisma.sql`s."sold_at"`)} = ${day}::date`;

  const [top] = await db.$queryRaw<Array<{ name: string; quantity: Prisma.Decimal }>>`
    SELECT p."name", SUM(i."quantity") AS quantity
    FROM "sale_items" i
    JOIN "sales" s ON s."id" = i."sale_id"
    JOIN "products" p ON p."id" = i."product_id"
    WHERE s."tenant_id" = ${businessId}::uuid AND s."status" = 'COMPLETED'
      AND ${localDay(Prisma.sql`s."sold_at"`)} = ${day}::date
    GROUP BY p."id", p."name"
    ORDER BY SUM(i."quantity") DESC, p."name"
    LIMIT 1`;

  // A product is low when its stock across warehouses is at or under its threshold.
  const low = await db.$queryRaw<Array<{ name: string }>>`
    SELECT p."name"
    FROM "products" p
    JOIN "stock_balances" b ON b."product_id" = p."id" AND b."tenant_id" = p."tenant_id"
    WHERE p."tenant_id" = ${businessId}::uuid AND p."status" = 'ACTIVE' AND p."track_stock" = true
      AND p."low_stock_threshold" IS NOT NULL AND p."low_stock_threshold" > 0
    GROUP BY p."id", p."name", p."low_stock_threshold"
    HAVING SUM(b."quantity") <= p."low_stock_threshold"
    ORDER BY SUM(b."quantity") ASC, p."name"`;

  const [debts] = await db.$queryRaw<
    Array<{
      due_today: Prisma.Decimal | null;
      due_today_count: bigint;
      overdue: Prisma.Decimal | null;
      overdue_count: bigint;
    }>
  >`
    SELECT
      COALESCE(SUM(d."outstanding_amount") FILTER (WHERE ${localDay(Prisma.sql`d."due_date"`)} = ${today}::date), 0) AS due_today,
      COUNT(*) FILTER (WHERE ${localDay(Prisma.sql`d."due_date"`)} = ${today}::date) AS due_today_count,
      COALESCE(SUM(d."outstanding_amount") FILTER (WHERE ${localDay(Prisma.sql`d."due_date"`)} < ${today}::date), 0) AS overdue,
      COUNT(*) FILTER (WHERE ${localDay(Prisma.sql`d."due_date"`)} < ${today}::date) AS overdue_count
    FROM "customer_debts" d
    WHERE d."tenant_id" = ${businessId}::uuid AND d."status" NOT IN ('PAID', 'CANCELLED') AND d."outstanding_amount" > 0`;

  const openFindings = await db.intelligenceFinding.count({ where: { businessId, status: "OPEN" } });

  return {
    businessName: business.name,
    currency: business.currency,
    day,
    sales: { count: Number(sales?.count ?? 0), total: money(sales?.total), grossProfit: money(sales?.profit) },
    topProduct: top ? { name: top.name, quantity: new Prisma.Decimal(top.quantity).toString() } : null,
    lowStock: { count: low.length, names: low.slice(0, 3).map((row) => row.name) },
    debts: {
      dueToday: money(debts?.due_today),
      dueTodayCount: Number(debts?.due_today_count ?? 0),
      overdue: money(debts?.overdue),
      overdueCount: Number(debts?.overdue_count ?? 0),
    },
    openFindings,
  };
}

function amount(currency: string, value: string) {
  return currency === "USD"
    ? `$${Number(value).toLocaleString("en-US", { minimumFractionDigits: 2 })}`
    : `${value} ${currency}`;
}

/** Plain text that reads well in WhatsApp and in an email. */
export function renderMorningBrief(
  figures: BriefFigures,
  options: { locale: BriefLocale; recipientName: string; link: string },
): string {
  const m = (value: string) => amount(figures.currency, value);
  const first = options.recipientName.split(/\s+/)[0] ?? options.recipientName;
  const so = options.locale === "so";
  const lines: string[] = [];
  lines.push(
    so ? `Subax wanaagsan ${first} — ${figures.businessName}` : `Good morning ${first} — ${figures.businessName}`,
  );
  lines.push("");
  lines.push(
    so
      ? `Shalay (${figures.day}): iib ${m(figures.sales.total)} (${figures.sales.count} iib) · faa'iido ${m(figures.sales.grossProfit)}`
      : `Yesterday (${figures.day}): sales ${m(figures.sales.total)} (${figures.sales.count} sales) · gross profit ${m(figures.sales.grossProfit)}`,
  );
  if (figures.topProduct) {
    lines.push(
      so
        ? `Alaabta ugu iibka badan: ${figures.topProduct.name} (${figures.topProduct.quantity})`
        : `Best seller: ${figures.topProduct.name} (${figures.topProduct.quantity})`,
    );
  }
  if (figures.lowStock.count) {
    const names =
      figures.lowStock.names.join(", ") + (figures.lowStock.count > figures.lowStock.names.length ? "…" : "");
    lines.push(
      so
        ? `⚠️ ${figures.lowStock.count} alaab ayaa dhammaanaysa: ${names}`
        : `⚠️ ${figures.lowStock.count} product(s) running low: ${names}`,
    );
  }
  if (figures.debts.dueTodayCount) {
    lines.push(
      so
        ? `💰 Deyn maanta dhacaysa: ${m(figures.debts.dueToday)} (${figures.debts.dueTodayCount})`
        : `💰 Debts due today: ${m(figures.debts.dueToday)} (${figures.debts.dueTodayCount})`,
    );
  }
  if (figures.debts.overdueCount) {
    lines.push(
      so
        ? `⏰ Deyn dhacday: ${m(figures.debts.overdue)} (${figures.debts.overdueCount})`
        : `⏰ Overdue debts: ${m(figures.debts.overdue)} (${figures.debts.overdueCount})`,
    );
  }
  if (figures.openFindings) {
    lines.push(
      so
        ? `🔎 ${figures.openFindings} arrin oo aan caadi ahayn ayaa sugaya in la eego`
        : `🔎 ${figures.openFindings} unusual thing(s) waiting for review`,
    );
  }
  if (!figures.lowStock.count && !figures.debts.dueTodayCount && !figures.debts.overdueCount && !figures.openFindings) {
    lines.push(so ? "✅ Wax degdeg ah oo maanta ku sugaya ma jiraan." : "✅ Nothing urgent is waiting for you today.");
  }
  lines.push("");
  lines.push(so ? `Faahfaahin: ${options.link}` : `Details: ${options.link}`);
  return lines.join("\n");
}
