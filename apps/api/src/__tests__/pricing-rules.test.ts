import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { canTransition, isExpired } from "../modules/sales-orders/domain/order-policy.js";
import { cashVariance, conflictTypeOf, expectedCash } from "../modules/pos/domain/pos-policy.js";
import { AppError } from "../lib/errors.js";
import {
  discountPercentOf,
  priceCart,
  priceLine,
  settleTenders,
  TenderError,
  withinDiscountLimit,
} from "../modules/sales/domain/pricing.js";

const D = (value: number | string) => new Prisma.Decimal(value);

describe("priceLine", () => {
  it("charges tax on what is left after the discount", () => {
    const line = priceLine({ unitPrice: D(10), quantity: D(3), taxRate: D(15), discountAmount: D(5) });
    expect(line.lineSubtotal.toFixed(2)).toBe("30.00");
    expect(line.taxAmount.toFixed(2)).toBe("3.75");
    expect(line.totalAmount.toFixed(2)).toBe("28.75");
  });
  it("takes a percent discount and never goes below zero", () => {
    expect(
      priceLine({ unitPrice: D(9.99), quantity: D(3), taxRate: D(0), discountPercent: D(10) }).discountAmount.toFixed(
        2,
      ),
    ).toBe("3.00");
    expect(
      priceLine({ unitPrice: D(5), quantity: D(1), taxRate: D(0), discountAmount: D(50) }).totalAmount.toFixed(2),
    ).toBe("0.00");
  });
});

describe("priceCart", () => {
  it("applies the sale discount after line discounts, capped at what is left", () => {
    const a = priceLine({ unitPrice: D(10), quantity: D(2), taxRate: D(0), discountAmount: D(2) });
    const b = priceLine({ unitPrice: D(5), quantity: D(1), taxRate: D(10) });
    const totals = priceCart([a, b], { discountPercent: D(10) });
    expect(totals.subtotal.toFixed(2)).toBe("25.00");
    expect(totals.orderDiscount.toFixed(2)).toBe("2.30");
    expect(totals.totalAmount.toFixed(2)).toBe("21.20");
    expect(priceCart([b], { discountAmount: D(100) }).orderDiscount.toFixed(2)).toBe("5.00");
  });
  it("checks the discount limit as a percent of the subtotal", () => {
    const totals = priceCart([priceLine({ unitPrice: D(100), quantity: D(1), taxRate: D(0), discountAmount: D(15) })]);
    expect(discountPercentOf(totals).toFixed(2)).toBe("15.00");
    expect(withinDiscountLimit(totals, D(15))).toBe(true);
    expect(withinDiscountLimit(totals, D(10))).toBe(false);
    expect(withinDiscountLimit(totals, null)).toBe(true);
  });
});

describe("settleTenders", () => {
  it("gives change only from cash", () => {
    const result = settleTenders(D(30), [
      { method: "EVC_PLUS", amount: D(10) },
      { method: "CASH", amount: D(50) },
    ]);
    expect(result.change.toFixed(2)).toBe("30.00");
    expect(result.paid.toFixed(2)).toBe("30.00");
    expect(result.payments.map((p) => [p.method, p.amount.toFixed(2)])).toEqual([
      ["EVC_PLUS", "10.00"],
      ["CASH", "20.00"],
    ]);
  });
  it("refuses non-cash tenders above the total", () => {
    expect(() => settleTenders(D(10), [{ method: "CARD", amount: D(11) }])).toThrow(TenderError);
  });
  it("leaves a remainder when short, and drops cash fully returned as change", () => {
    expect(settleTenders(D(50), [{ method: "ZAAD", amount: D(20) }]).remainder.toFixed(2)).toBe("30.00");
    const exact = settleTenders(D(10), [
      { method: "CARD", amount: D(10) },
      { method: "CASH", amount: D(5) },
    ]);
    expect(exact.change.toFixed(2)).toBe("5.00");
    expect(exact.payments).toHaveLength(1);
  });
});

describe("cash drawer and order rules", () => {
  it("works out expected cash and the variance", () => {
    const expected = expectedCash({ openingFloat: D(20), cashReceived: D(40), cashRefunded: D(10) });
    expect(expected.toFixed(2)).toBe("50.00");
    expect(cashVariance(D(48), expected).toFixed(2)).toBe("-2.00");
  });
  it("classifies offline conflicts", () => {
    expect(conflictTypeOf(new AppError(409, "PRICE_CHANGED", "x"))).toBe("PRICE_CHANGED");
    expect(conflictTypeOf(new AppError(404, "NOT_FOUND", "x"))).toBe("INVALID_CONFIGURATION");
    expect(conflictTypeOf(new Error("boom"))).toBeNull();
  });
  it("allows only forward order transitions and expires quotations", () => {
    expect(canTransition("QUOTATION", "CONFIRMED")).toBe(true);
    expect(canTransition("FULFILLED", "CANCELLED")).toBe(false);
    expect(isExpired({ status: "QUOTATION", validUntil: new Date(Date.now() - 1000) })).toBe(true);
    expect(isExpired({ status: "CONFIRMED", validUntil: new Date(Date.now() - 1000) })).toBe(false);
  });
});
