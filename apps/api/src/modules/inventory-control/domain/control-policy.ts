import { Prisma } from "@prisma/client";

/** Pure rules for stock counts and reservations. */

export const MAX_COUNT_LINES = 5000;

/** Serials the system expects but nobody found, and serials found that the system did not expect. */
export function serialDifference(expected: string[], counted: string[]) {
  const expectedSet = new Set(expected);
  const countedSet = new Set(counted.map((serial) => serial.trim()).filter(Boolean));
  return {
    missing: [...expectedSet].filter((serial) => !countedSet.has(serial)).sort(),
    extra: [...countedSet].filter((serial) => !expectedSet.has(serial)).sort(),
  };
}

/**
 * The adjustment a counted line posts: counted minus what the system holds
 * at posting time. Stock that moved between opening and posting the count
 * (a sale at the till) is therefore not double-counted, provided the shelf
 * was counted after those movements.
 */
export function countDelta(counted: Prisma.Decimal, systemAtPosting: Prisma.Decimal) {
  return counted.minus(systemAtPosting);
}

/** Stock free to sell or reserve: physical minus reserved, never below zero. */
export function availableStock(quantity: Prisma.Decimal, reserved: Prisma.Decimal) {
  return Prisma.Decimal.max(quantity.minus(reserved), 0);
}

export function nextCountNumber(existing: number) {
  return `CNT-${String(existing + 1).padStart(6, "0")}`;
}
