import { describe, expect, it } from "vitest";
import { toRangeQuery } from "./dates";

const range = { startDate: "2026-03-10", endDate: "2026-03-10" };

describe("toRangeQuery", () => {
  it.each([
    ["Africa/Mogadishu", "2026-03-09T21:00:00.000Z", "2026-03-10T20:59:59.999Z"],
    ["UTC", "2026-03-10T00:00:00.000Z", "2026-03-10T23:59:59.999Z"],
    ["America/Los_Angeles", "2026-03-10T07:00:00.000Z", "2026-03-11T06:59:59.999Z"],
    ["Pacific/Auckland", "2026-03-09T11:00:00.000Z", "2026-03-10T10:59:59.999Z"],
    ["Pacific/Kiritimati", "2026-03-09T10:00:00.000Z", "2026-03-10T09:59:59.999Z"],
  ])("covers exactly one calendar day in %s", (zone, startDate, endDate) => {
    expect(toRangeQuery(range, zone)).toEqual({ startDate, endDate });
  });
});
