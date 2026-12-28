import { toBase, type SecondCurrency } from "@/features/currency/lib/convert";
import {
  add,
  isGreaterThan,
  isNegative,
  mustParseDecimal,
  parseDecimal,
  subtract,
  toFixed,
  ZERO,
} from "./decimal-math";

/** `currency` set: cash in the business's second currency, with `amount` in that currency. */
export type TenderDraft = { id: string; method: string; amount: string; reference: string; currency?: string };

export type TenderPreview = {
  tendered: string;
  change: string;
  remainder: string;
  /** Card, mobile money and transfers above the total: the server refuses this. */
  nonCashOver: boolean;
  valid: boolean;
};

/** Mirrors `settleTenders` in the API: only cash gives change; anything short is the remainder. */
export function previewTenders(total: string, tenders: TenderDraft[], second?: SecondCurrency | null): TenderPreview {
  const due = mustParseDecimal(total);
  let cash = ZERO;
  let other = ZERO;
  let valid = true;
  for (const tender of tenders) {
    let amount = parseDecimal(tender.amount.trim() || "0");
    if (!amount || isNegative(amount)) {
      valid = false;
      continue;
    }
    if (tender.currency) {
      // Cash in the second currency counts at today's rate, to the cent (as the API does).
      if (!second || second.currency !== tender.currency) {
        valid = false;
        continue;
      }
      amount = mustParseDecimal(toBase(tender.amount.trim() || "0", second.rate));
    }
    if (tender.method === "CASH") cash = add(cash, amount);
    else other = add(other, amount);
  }
  const tendered = add(cash, other);
  const change = isGreaterThan(tendered, due) ? subtract(tendered, due) : ZERO;
  const remainder = isGreaterThan(due, tendered) ? subtract(due, tendered) : ZERO;
  const nonCashOver = isGreaterThan(other, due);
  return {
    tendered: toFixed(tendered, 2),
    change: toFixed(change, 2),
    remainder: toFixed(remainder, 2),
    nonCashOver,
    valid: valid && !nonCashOver,
  };
}

/** A fresh id per checkout, kept across retries so the server records it once. */
export function newClientTransactionId(): string {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `pos-${random}`;
}
