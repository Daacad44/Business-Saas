import { Prisma, type PosConflictType } from "@prisma/client";
import { AppError } from "../../../lib/errors.js";

const ZERO = new Prisma.Decimal(0);

/** What should be in the drawer: the float, plus cash taken, less cash handed back. */
export function expectedCash(args: {
  openingFloat: Prisma.Decimal;
  cashReceived: Prisma.Decimal | null;
  cashRefunded: Prisma.Decimal | null;
}) {
  return args.openingFloat.plus(args.cashReceived ?? ZERO).minus(args.cashRefunded ?? ZERO);
}

/** Positive: more cash than expected. Negative: short. */
export function cashVariance(counted: Prisma.Decimal, expected: Prisma.Decimal) {
  return counted.minus(expected);
}

/**
 * Blueprint 18.3: which conflict an offline sale ran into. Anything the
 * business must look at (prices, stock, configuration) is a conflict that
 * needs a manager; nothing is overwritten silently.
 */
export function conflictTypeOf(error: unknown): PosConflictType | null {
  if (!(error instanceof AppError) || error.status >= 500) return null;
  switch (error.code) {
    case "PRICE_CHANGED":
      return "PRICE_CHANGED";
    case "INSUFFICIENT_STOCK":
      return "INSUFFICIENT_STOCK";
    case "SESSION_CLOSED":
      return "SESSION_CLOSED";
    case "CASHIER_SUSPENDED":
      return "CASHIER_SUSPENDED";
    default:
      return "INVALID_CONFIGURATION";
  }
}

/** Resolutions a manager may choose for each conflict. */
export function allowedResolutions(type: PosConflictType): Array<"ACCEPT" | "RETRY" | "REJECT"> {
  switch (type) {
    case "PRICE_CHANGED":
    case "SESSION_CLOSED":
    case "CASHIER_SUSPENDED":
      return ["ACCEPT", "REJECT"];
    case "INSUFFICIENT_STOCK":
    case "INVALID_CONFIGURATION":
      return ["RETRY", "REJECT"];
  }
}

export const POS_SALE_LOCK = "pos-sale";
