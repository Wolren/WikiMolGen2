import { describe, expect, it } from "vitest";
import { localIsoDate } from "./local-date.js";

describe("localIsoDate", () => {
  it("reads the local calendar day, not the UTC one", () => {
    // Just after local midnight: a UTC date is the day before in any zone east of UTC.
    expect(localIsoDate(new Date(2026, 11, 7, 0, 30))).toBe("2026-12-07");
    // Just before local midnight: a UTC date is the day after in any zone west of UTC.
    expect(localIsoDate(new Date(2026, 11, 7, 23, 30))).toBe("2026-12-07");
  });

  it("pads a single-digit month and day", () => {
    expect(localIsoDate(new Date(2026, 0, 5, 12))).toBe("2026-01-05");
  });
});
