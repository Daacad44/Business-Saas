import { describe, expect, it } from "vitest";
import { isDue, syncBackoffMs } from "./offline-store";

describe("offline sync backoff", () => {
  it("doubles the wait after each failure, up to ten minutes", () => {
    expect(syncBackoffMs(1)).toBe(15_000);
    expect(syncBackoffMs(2)).toBe(30_000);
    expect(syncBackoffMs(3)).toBe(60_000);
    expect(syncBackoffMs(20)).toBe(600_000);
  });

  it("sends a sale that never failed, or whose wait is over", () => {
    const now = Date.parse("2026-12-29T10:00:00Z");
    expect(isDue({ nextAttemptAt: null }, now)).toBe(true);
    expect(isDue({ nextAttemptAt: "2026-12-29T09:59:59Z" }, now)).toBe(true);
    expect(isDue({ nextAttemptAt: "2026-12-29T10:00:30Z" }, now)).toBe(false);
  });
});
