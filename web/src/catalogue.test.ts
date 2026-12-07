import { describe, expect, it } from "vitest";
import { exactProtein } from "./catalogue.js";

describe("exactProtein", () => {
  it("matches a label exactly", () => {
    expect(exactProtein("ubiquitin")?.id).toBe("1UBQ");
    expect(exactProtein("Haemoglobin, deoxy")?.id).toBe("4HHB");
  });

  it("matches one synonym, not the whole list", () => {
    expect(exactProtein("hemoglobin")?.id).toBe("4HHB");
    expect(exactProtein("muramidase")?.id).toBe("2LYZ");
  });

  it("does not match a prefix, a compound or an empty query", () => {
    expect(exactProtein("ubiq")).toBeNull();
    expect(exactProtein("aspirin")).toBeNull();
    expect(exactProtein("  ")).toBeNull();
  });
});
