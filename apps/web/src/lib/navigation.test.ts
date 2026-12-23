import { MODULE_KEYS } from "@daljir/types";
import { describe, expect, it } from "vitest";
import { activeHref, homePath, visibleGroups } from "./navigation";

const modules = [...MODULE_KEYS];

describe("navigation", () => {
  it("shows a page only with both the permission and the module", () => {
    const keys = (access: Parameters<typeof visibleGroups>[0]) => visibleGroups(access).map((group) => group.key);
    expect(keys({ permissions: ["sales.create", "expenses.read"], modules })).toEqual(["pos", "finance"]);
    expect(keys({ permissions: ["sales.create", "expenses.read"], modules: ["pos"] })).toEqual(["pos"]);
  });

  it("starts a member on the first page they can use", () => {
    expect(homePath({ permissions: ["sales.create"], modules })).toBe("/pos");
    expect(homePath({ permissions: [], modules })).toBe("/account");
  });

  it("matches the most specific entry", () => {
    expect(activeHref("/purchases/returns/1")).toBe("/purchases/returns");
    expect(activeHref("/purchases/1")).toBe("/purchases");
    expect(activeHref("/settings/team")).toBe("/settings/team");
  });
});
