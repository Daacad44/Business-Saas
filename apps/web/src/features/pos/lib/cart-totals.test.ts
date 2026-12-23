import { describe, expect, it } from "vitest";
import { previewCartTotals } from "./cart-totals";

describe("previewCartTotals", () => {
  it("shows a total equal to the sum of its rounded lines, like the API", () => {
    const line = { unitPrice: "0.35", quantity: "1", taxRate: "5", discountAmount: "0" };
    const preview = previewCartTotals([line, line, line]);
    expect(preview.lines.map((row) => row.lineTotal)).toEqual(["0.37", "0.37", "0.37"]);
    expect(preview.totalAmount).toBe("1.11");
  });

  it("applies line discount, tax, then the order discount", () => {
    const preview = previewCartTotals([{ unitPrice: "100", quantity: "2", taxRate: "10", discountAmount: "20" }], "18");
    expect(preview).toMatchObject({
      subtotal: "200.00",
      discountAmount: "38.00",
      taxAmount: "18.00",
      totalAmount: "180.00",
    });
  });
});
