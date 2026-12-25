import type { Prisma } from "@prisma/client";

/** Offset of `timeZone` from UTC at `date`, in ms (same approach as @daljir/automation). */
function offsetMs(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const map: Record<string, number> = {};
  for (const part of parts) if (part.type !== "literal") map[part.type] = Number(part.value);
  const asUtc = Date.UTC(map.year!, map.month! - 1, map.day!, map.hour!, map.minute!, map.second!);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Midnight at the start of the month containing `date`, in `timeZone`. */
export function monthStart(date: Date, timeZone: string) {
  const local = new Date(date.getTime() + offsetMs(date, timeZone));
  const guess = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1);
  return new Date(guess - offsetMs(new Date(guess), timeZone));
}

/** The month after the one starting at `start`. */
export function nextMonthStart(start: Date, timeZone: string) {
  // Mid-month is safely inside the next month whatever the offset.
  return monthStart(new Date(start.getTime() + 40 * 86_400_000), timeZone);
}

export function periodName(start: Date, timeZone: string) {
  const local = new Date(start.getTime() + offsetMs(start, timeZone) + 3_600_000);
  return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The calendar month containing `date`, created OPEN if it does not exist yet. */
export async function periodContaining(tx: Prisma.TransactionClient, businessId: string, date: Date, timeZone: string) {
  const startsAt = monthStart(date, timeZone);
  const found = await tx.accountingPeriod.findUnique({ where: { businessId_startsAt: { businessId, startsAt } } });
  if (found) return found;
  return tx.accountingPeriod.upsert({
    where: { businessId_startsAt: { businessId, startsAt } },
    update: {},
    create: { businessId, startsAt, endsAt: nextMonthStart(startsAt, timeZone), name: periodName(startsAt, timeZone) },
  });
}

/**
 * Where an entry dated `date` is posted. Into its own month while that month
 * is open; once the month is closed, on the first day of the next open month
 * (the closed books are never touched).
 */
export async function postingPeriod(tx: Prisma.TransactionClient, businessId: string, date: Date, timeZone: string) {
  let period = await periodContaining(tx, businessId, date, timeZone);
  let entryDate = date;
  for (let guard = 0; period.status === "CLOSED" && guard < 240; guard += 1) {
    period = await periodContaining(tx, businessId, period.endsAt, timeZone);
    entryDate = period.startsAt;
  }
  if (period.status === "CLOSED") throw new Error("No open accounting period to post into");
  return { period, entryDate };
}
