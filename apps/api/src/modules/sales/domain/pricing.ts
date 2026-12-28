import { Prisma } from "@prisma/client";

/**
 * Pure money rules for a sale, a POS checkout and a sales order. No database
 * access here, so every rule is unit tested on its own (blueprint 20.1:
 * pricing rules, discount calculations, financial calculations).
 *
 * Every amount is rounded to the cent before it is summed, so a total always
 * equals the sum of the lines printed on the receipt.
 */

const ZERO = new Prisma.Decimal(0);
const HUNDRED = new Prisma.Decimal(100);

export type LineInput = {
  unitPrice: Prisma.Decimal;
  quantity: Prisma.Decimal;
  /** Percent, e.g. 5 for 5%. */
  taxRate: Prisma.Decimal;
  discountAmount?: Prisma.Decimal;
  /** Percent of the line subtotal. Wins over discountAmount when both are given. */
  discountPercent?: Prisma.Decimal;
};

export type PricedLine = {
  lineSubtotal: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
};

function clamp(value: Prisma.Decimal, min: Prisma.Decimal, max: Prisma.Decimal) {
  if (value.lt(min)) return min;
  if (value.gt(max)) return max;
  return value;
}

function percentOf(base: Prisma.Decimal, percent: Prisma.Decimal) {
  return base.times(percent).dividedBy(HUNDRED).toDecimalPlaces(2);
}

/** Tax is charged on what is left after the line discount. A discount never makes a line negative. */
export function priceLine(input: LineInput): PricedLine {
  const lineSubtotal = input.unitPrice.times(input.quantity).toDecimalPlaces(2);
  const requested = input.discountPercent
    ? percentOf(lineSubtotal, clamp(input.discountPercent, ZERO, HUNDRED))
    : (input.discountAmount ?? ZERO).toDecimalPlaces(2);
  const discountAmount = clamp(requested, ZERO, lineSubtotal);
  const taxable = lineSubtotal.minus(discountAmount);
  const taxAmount = percentOf(taxable, input.taxRate);
  return { lineSubtotal, discountAmount, taxAmount, totalAmount: taxable.plus(taxAmount) };
}

export type CartTotals = {
  subtotal: Prisma.Decimal;
  lineDiscount: Prisma.Decimal;
  /** The discount on the whole sale, on top of the line discounts. */
  orderDiscount: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
};

/**
 * The sale-wide discount comes off what is left after line discounts. As
 * before Phase 4 it does not reduce tax already worked out per line.
 */
export function priceCart(
  lines: PricedLine[],
  order: { discountAmount?: Prisma.Decimal; discountPercent?: Prisma.Decimal } = {},
): CartTotals {
  const subtotal = lines.reduce((sum, line) => sum.plus(line.lineSubtotal), ZERO);
  const lineDiscount = lines.reduce((sum, line) => sum.plus(line.discountAmount), ZERO);
  const taxAmount = lines.reduce((sum, line) => sum.plus(line.taxAmount), ZERO);
  const remaining = subtotal.minus(lineDiscount);
  const requested = order.discountPercent
    ? percentOf(remaining, clamp(order.discountPercent, ZERO, HUNDRED))
    : (order.discountAmount ?? ZERO).toDecimalPlaces(2);
  const orderDiscount = clamp(requested, ZERO, remaining);
  const discountAmount = lineDiscount.plus(orderDiscount);
  return {
    subtotal,
    lineDiscount,
    orderDiscount,
    discountAmount,
    taxAmount,
    totalAmount: subtotal.minus(discountAmount).plus(taxAmount),
  };
}

/** Discount as a percent of the subtotal, 2 dp. A zero subtotal has a 0% discount. */
export function discountPercentOf(totals: Pick<CartTotals, "subtotal" | "discountAmount">) {
  if (totals.subtotal.lte(0)) return ZERO;
  return totals.discountAmount.times(HUNDRED).dividedBy(totals.subtotal).toDecimalPlaces(2);
}

/** True when the discount is within the limit. A null limit means no limit. */
export function withinDiscountLimit(
  totals: Pick<CartTotals, "subtotal" | "discountAmount">,
  maxDiscountPercent: Prisma.Decimal | null,
) {
  if (maxDiscountPercent === null) return true;
  return discountPercentOf(totals).lte(maxDiscountPercent);
}

/** Cash handed over in the business's second currency, and the rate it was taken at. */
export type ForeignCash = { currency: string; amount: Prisma.Decimal; rate: Prisma.Decimal };

/** `amount` is always in the base currency; `foreign` says what was actually handed over. */
export type Tender = {
  method: string;
  amount: Prisma.Decimal;
  reference?: string | null;
  foreign?: ForeignCash | null;
};

export type SettledPayment = {
  method: string;
  amount: Prisma.Decimal;
  reference: string | null;
  foreign: ForeignCash | null;
};

export type Settlement = {
  /** What each tender pays towards the sale. Cash is net of change; zero rows are dropped. */
  payments: SettledPayment[];
  tendered: Prisma.Decimal;
  change: Prisma.Decimal;
  paid: Prisma.Decimal;
  /** Left unpaid: must go on the customer's account. */
  remainder: Prisma.Decimal;
};

export class TenderError extends Error {}

/**
 * Splits what the customer handed over across the amount owed.
 *
 * - Only cash can be more than what is owed; the excess is change.
 * - Card, mobile money and transfers are exact amounts, so together they may
 *   not exceed the total (the customer would be owed change on a card).
 * - Anything short of the total is the remainder, which the caller puts on
 *   credit or refuses.
 */
export function settleTenders(total: Prisma.Decimal, tenders: Tender[]): Settlement {
  const cash = tenders.filter((tender) => tender.method === "CASH");
  const other = tenders.filter((tender) => tender.method !== "CASH");
  const otherTotal = other.reduce((sum, tender) => sum.plus(tender.amount), ZERO);
  const cashTotal = cash.reduce((sum, tender) => sum.plus(tender.amount), ZERO);
  if (otherTotal.gt(total)) {
    throw new TenderError("Card, mobile money and transfer payments cannot be more than the amount due");
  }
  const tendered = otherTotal.plus(cashTotal);
  const change = tendered.gt(total) ? tendered.minus(total) : ZERO;
  const paid = tendered.minus(change);

  const payments: Settlement["payments"] = other.map((tender) => ({
    method: tender.method,
    amount: tender.amount,
    reference: tender.reference ?? null,
    foreign: tender.foreign ?? null,
  }));
  // Change comes out of the cash tenders, last first.
  let changeLeft = change;
  const cashKept = [...cash].reverse().map((tender) => {
    const back = changeLeft.gt(tender.amount) ? tender.amount : changeLeft;
    changeLeft = changeLeft.minus(back);
    return {
      method: tender.method,
      amount: tender.amount.minus(back),
      reference: tender.reference ?? null,
      foreign: tender.foreign ?? null,
    };
  });
  payments.push(...cashKept.reverse());

  return {
    payments: payments.filter((payment) => payment.amount.gt(0)),
    tendered,
    change,
    paid,
    remainder: total.minus(paid),
  };
}
