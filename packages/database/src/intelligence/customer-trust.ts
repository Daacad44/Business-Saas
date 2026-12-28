import { Prisma, type PrismaClient } from "@prisma/client";

/**
 * How much a business can trust a customer with credit, from how they paid before.
 *
 * Every debt the customer has had with this business counts:
 * - paid on time: the last payment fell on or before the due date (in the business's time zone);
 * - paid late: by how many days;
 * - still open and overdue: how much and how long.
 *
 * The score runs 0 to 100. A customer with no debts yet is NEW and has no score.
 * The rules are simple on purpose, so the owner can see why a customer has their grade
 * (the reasons come with it).
 */

export type TrustGrade = "NEW" | "GOOD" | "FAIR" | "RISKY";

export type TrustReason =
  | { code: "NEW" }
  | { code: "ON_TIME"; count: number }
  | { code: "LATE"; count: number; averageDays: number }
  | { code: "OVERDUE"; count: number; amount: string; days: number };

export type CustomerTrust = {
  customerId: string;
  grade: TrustGrade;
  score: number | null;
  debts: number;
  onTime: number;
  late: number;
  overdue: number;
  overdueAmount: string;
  outstanding: string;
  /** A credit limit that fits how the customer pays; null for a new customer. */
  suggestedLimit: string | null;
  reasons: TrustReason[];
};

type Db = PrismaClient | Prisma.TransactionClient;

type Row = {
  customer_id: string;
  debts: bigint;
  on_time: bigint;
  late: bigint;
  late_days: number | null;
  overdue: bigint;
  overdue_amount: Prisma.Decimal | null;
  overdue_days: number | null;
  outstanding: Prisma.Decimal | null;
  average_principal: Prisma.Decimal | null;
};

export function gradeFor(score: number | null): TrustGrade {
  if (score === null) return "NEW";
  if (score >= 80) return "GOOD";
  if (score >= 60) return "FAIR";
  return "RISKY";
}

/** The score from the counts; exported so the rule can be tested on its own. */
export function trustScore(input: {
  onTime: number;
  late: number;
  averageLateDays: number;
  overdue: number;
  overdueDays: number;
}): number | null {
  const closed = input.onTime + input.late;
  if (closed === 0 && input.overdue === 0) return null;
  // Paying on time is what earns trust: 40 for someone with no closed debts, up to 100.
  let score = closed ? 40 + 60 * (input.onTime / closed) : 60;
  // Paying late costs more the later it was.
  if (input.late) score -= Math.min(15, Math.round(input.averageLateDays / 3));
  // Money overdue now costs the most.
  score -= Math.min(60, input.overdue * 25);
  if (input.overdueDays > 30) score -= 10;
  return Math.max(0, Math.min(100, Math.round(score)));
}

/** Rounds a suggested limit to a figure people use: 10s below 1,000, 50s above. */
function roundLimit(value: Prisma.Decimal): string {
  const step = value.greaterThanOrEqualTo(1000) ? 50 : 10;
  return value.dividedBy(step).floor().times(step).toFixed(2);
}

export async function customerTrust(
  db: Db,
  businessId: string,
  customerIds: string[],
): Promise<Map<string, CustomerTrust>> {
  const result = new Map<string, CustomerTrust>();
  if (!customerIds.length) return result;
  const business = await db.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
  const tz = business.timezone;
  const localDay = (column: Prisma.Sql) => Prisma.sql`((${column}) AT TIME ZONE 'UTC' AT TIME ZONE ${tz})::date`;
  const today = Prisma.sql`(now() AT TIME ZONE ${tz})::date`;

  const rows = await db.$queryRaw<Row[]>`
    WITH last_payment AS (
      SELECT p."debt_id", MAX(p."paid_at") AS paid_at
      FROM "debt_payments" p
      WHERE p."tenant_id" = ${businessId}::uuid
      GROUP BY p."debt_id"
    ), debts AS (
      SELECT d.*,
             ${localDay(Prisma.sql`d."due_date"`)} AS due_day,
             CASE WHEN lp.paid_at IS NULL THEN NULL ELSE ${localDay(Prisma.sql`lp.paid_at`)} END AS paid_day
      FROM "customer_debts" d
      LEFT JOIN last_payment lp ON lp."debt_id" = d."id"
      WHERE d."tenant_id" = ${businessId}::uuid
        AND d."customer_id" = ANY(${customerIds}::uuid[])
        AND d."status" <> 'CANCELLED'
    )
    SELECT "customer_id",
           COUNT(*) AS debts,
           COUNT(*) FILTER (WHERE "status" = 'PAID' AND paid_day <= due_day) AS on_time,
           COUNT(*) FILTER (WHERE "status" = 'PAID' AND paid_day > due_day) AS late,
           AVG(paid_day - due_day) FILTER (WHERE "status" = 'PAID' AND paid_day > due_day)::float AS late_days,
           COUNT(*) FILTER (WHERE "status" <> 'PAID' AND "outstanding_amount" > 0 AND due_day < ${today}) AS overdue,
           SUM("outstanding_amount") FILTER (WHERE "status" <> 'PAID' AND due_day < ${today}) AS overdue_amount,
           MAX(${today} - due_day) FILTER (WHERE "status" <> 'PAID' AND "outstanding_amount" > 0 AND due_day < ${today})::float AS overdue_days,
           SUM("outstanding_amount") FILTER (WHERE "status" <> 'PAID') AS outstanding,
           AVG("principal_amount") FILTER (WHERE "status" = 'PAID') AS average_principal
    FROM debts
    GROUP BY "customer_id"`;

  const byCustomer = new Map(rows.map((row) => [row.customer_id, row]));
  for (const customerId of customerIds) {
    const row = byCustomer.get(customerId);
    const onTime = Number(row?.on_time ?? 0);
    const late = Number(row?.late ?? 0);
    const overdue = Number(row?.overdue ?? 0);
    const averageLateDays = Math.round(row?.late_days ?? 0);
    const overdueDays = Math.round(row?.overdue_days ?? 0);
    const score = trustScore({ onTime, late, averageLateDays, overdue, overdueDays });
    const grade = gradeFor(score);
    const overdueAmount = new Prisma.Decimal(row?.overdue_amount ?? 0);

    const reasons: TrustReason[] = [];
    if (grade === "NEW") reasons.push({ code: "NEW" });
    if (onTime) reasons.push({ code: "ON_TIME", count: onTime });
    if (late) reasons.push({ code: "LATE", count: late, averageDays: averageLateDays });
    if (overdue) reasons.push({ code: "OVERDUE", count: overdue, amount: overdueAmount.toFixed(2), days: overdueDays });

    // What they borrowed and repaid on average, times how far they can be trusted.
    const average = new Prisma.Decimal(row?.average_principal ?? 0);
    const factor = grade === "GOOD" ? 2 : grade === "FAIR" ? 1 : 0;
    const suggestedLimit = grade === "NEW" ? null : roundLimit(average.times(factor));

    result.set(customerId, {
      customerId,
      grade,
      score,
      debts: Number(row?.debts ?? 0),
      onTime,
      late,
      overdue,
      overdueAmount: overdueAmount.toFixed(2),
      outstanding: new Prisma.Decimal(row?.outstanding ?? 0).toFixed(2),
      suggestedLimit,
      reasons,
    });
  }
  return result;
}
