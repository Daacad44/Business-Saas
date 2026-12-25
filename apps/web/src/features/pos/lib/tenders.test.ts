import { describe, expect, it } from "vitest";
import { previewTenders } from "./tenders";

const tender = (method: string, amount: string) => ({ id: method + amount, method, amount, reference: "" });

describe("previewTenders", () => {
  it("gives change from cash only", () => {
    const result = previewTenders("30.00", [tender("EVC_PLUS", "10"), tender("CASH", "50")]);
    expect(result).toMatchObject({ tendered: "60.00", change: "30.00", remainder: "0.00", valid: true });
  });
  it("flags card or mobile money above the total", () => {
    expect(previewTenders("10.00", [tender("CARD", "12")]).valid).toBe(false);
  });
  it("shows what is left to put on account", () => {
    expect(previewTenders("50.00", [tender("ZAAD", "20")]).remainder).toBe("30.00");
  });
  it("rejects amounts that are not numbers", () => {
    expect(previewTenders("5.00", [tender("CASH", "abc")]).valid).toBe(false);
  });
});
