import { Prisma } from "@prisma/client";

/**
 * A second currency at the till (ADR-0019). The books stay in the base currency; cash
 * handed over in the second currency is worked out in the base currency at the
 * business's rate, and the till shows totals and change in both.
 *
 * `rate` is units of the second currency for one unit of the base (27,000 shillings to
 * the dollar is 27000).
 */

/** Cash in the second currency, in the base currency, to the cent. */
export function toBase(amount: Prisma.Decimal, rate: Prisma.Decimal) {
  return amount.dividedBy(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** What to ask for in the second currency: rounded up to a note, so the customer never pays short. */
export function askFor(base: Prisma.Decimal, rate: Prisma.Decimal, step: Prisma.Decimal) {
  return base.times(rate).dividedBy(step).toDecimalPlaces(0, Prisma.Decimal.ROUND_CEIL).times(step);
}

/** Change in the second currency: to the nearest note. */
export function changeIn(base: Prisma.Decimal, rate: Prisma.Decimal, step: Prisma.Decimal) {
  return base.times(rate).dividedBy(step).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).times(step);
}

export type ForeignCash = { currency: string; amount: Prisma.Decimal; rate: Prisma.Decimal };

/** A tender as the till sent it, with cash in the second currency worked out in the base. */
export function tenderFromInput(tender: {
  method: string;
  amount: number;
  reference?: string;
  currency?: string;
  exchangeRate?: number;
}) {
  if (tender.currency && tender.exchangeRate !== undefined) {
    const foreign: ForeignCash = {
      currency: tender.currency,
      amount: new Prisma.Decimal(tender.amount),
      rate: new Prisma.Decimal(tender.exchangeRate),
    };
    return {
      method: tender.method,
      amount: toBase(foreign.amount, foreign.rate),
      reference: tender.reference ?? null,
      foreign,
    };
  }
  return { method: tender.method, amount: new Prisma.Decimal(tender.amount), reference: tender.reference ?? null };
}
