import { describe, expect, it } from "vitest";
import { previewTenders } from "@/features/pos/lib/tenders";
import { askFor, changeIn, formatSecond, toBase } from "./convert";

const sos = { currency: "SOS", rate: "27500", step: "1000" };

describe("second currency at the till", () => {
  it("matches the API: to the cent, notes rounded up to ask, change to the nearest note", () => {
    expect(toBase("850000", "27500")).toBe("30.91");
    expect(askFor("56.37", { currency: "SOS", rate: "27000", step: "1000" })).toBe("1522000");
    expect(askFor("30.00", sos)).toBe("825000");
    expect(changeIn("0.91", sos)).toBe("25000");
    expect(changeIn("3.63", { currency: "SOS", rate: "27000", step: "500" })).toBe("98000");
    expect(formatSecond("825000", "SOS")).toBe("825,000 Sh");
  });

  it("counts shillings in dollars when working out change and what is left", () => {
    const paid = previewTenders(
      "30.00",
      [{ id: "a", method: "CASH", amount: "850000", reference: "", currency: "SOS" }],
      sos,
    );
    expect(paid).toMatchObject({ tendered: "30.91", change: "0.91", remainder: "0.00", valid: true });

    const mixed = previewTenders(
      "30.00",
      [
        { id: "a", method: "CASH", amount: "20", reference: "" },
        { id: "b", method: "CASH", amount: "275000", reference: "", currency: "SOS" },
      ],
      sos,
    );
    expect(mixed).toMatchObject({ tendered: "30.00", change: "0.00", remainder: "0.00" });

    // Without a rate, shillings cannot be counted.
    const noRate = previewTenders("30.00", [
      { id: "a", method: "CASH", amount: "850000", reference: "", currency: "SOS" },
    ]);
    expect(noRate.valid).toBe(false);
  });
});
