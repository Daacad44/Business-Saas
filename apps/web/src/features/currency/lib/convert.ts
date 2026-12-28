import {
  ceilToInteger,
  divide,
  multiply,
  mustParseDecimal,
  roundToInteger,
  toFixed,
} from "@/features/pos/lib/decimal-math";

/**
 * Same arithmetic as the API (ADR-0019): cash in the second currency counts in the base
 * currency to the cent; the till asks for whole notes rounded up, and gives change to the
 * nearest note. `rate` is units of the second currency for one unit of the base.
 */
export type SecondCurrency = { currency: string; rate: string; step: string };

export function toBase(amount: string, rate: string): string {
  return toFixed(divide(mustParseDecimal(amount), mustParseDecimal(rate)), 2);
}

export function askFor(base: string, second: SecondCurrency): string {
  const step = mustParseDecimal(second.step);
  const notes = ceilToInteger(divide(multiply(mustParseDecimal(base), mustParseDecimal(second.rate)), step));
  return toFixed(multiply(notes, step), 0);
}

export function changeIn(base: string, second: SecondCurrency): string {
  const step = mustParseDecimal(second.step);
  const notes = roundToInteger(divide(multiply(mustParseDecimal(base), mustParseDecimal(second.rate)), step));
  return toFixed(multiply(notes, step), 0);
}

const SIGNS: Record<string, string> = { SOS: "Sh", SLSH: "Sl.Sh", KES: "KSh", ETB: "Br", DJF: "Fdj", USD: "$" };

/** The short sign people use for a currency: Sh for Somali shillings. */
export const currencySign = (code: string) => SIGNS[code] ?? code;

/** "825,000 Sh": whole units, grouped, with the sign after. */
export function formatSecond(amount: string, code: string): string {
  const whole = Number(toFixed(mustParseDecimal(amount), 0));
  return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(whole)} ${currencySign(code)}`;
}
