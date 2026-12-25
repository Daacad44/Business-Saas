import { describe, expect, it } from "vitest";
import { escapeCsvCell } from "./csv";

describe("escapeCsvCell", () => {
  it("keeps numbers and plain text as they are", () => {
    expect(escapeCsvCell("-10.00")).toBe("-10.00");
    expect(escapeCsvCell("Hodan Market")).toBe("Hodan Market");
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(escapeCsvCell('Rice, "5kg"')).toBe('"Rice, ""5kg"""');
  });

  it("turns would-be formulas into text", () => {
    expect(escapeCsvCell('=HYPERLINK("http://x")')).toBe('"\'=HYPERLINK(""http://x"")"');
    expect(escapeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(escapeCsvCell("-2+3")).toBe("'-2+3");
  });
});
