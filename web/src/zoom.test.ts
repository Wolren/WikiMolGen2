import { describe, expect, it } from "vitest";
import { MAX_WHEEL_NOTCHES, wheelNotches } from "./zoom.js";

describe("wheelNotches", () => {
  it("maps one mouse notch to one zoom notch, up is in", () => {
    expect(wheelNotches(-100)).toBe(1);
    expect(wheelNotches(100)).toBe(-1);
  });

  it("keeps trackpad deltas fractional instead of stepping", () => {
    expect(wheelNotches(-20)).toBeCloseTo(0.2);
    expect(wheelNotches(7)).toBeCloseTo(-0.07);
  });

  it("clamps a fling to the largest allowed step", () => {
    expect(wheelNotches(-5000)).toBe(MAX_WHEEL_NOTCHES);
    expect(wheelNotches(5000)).toBe(-MAX_WHEEL_NOTCHES);
  });

  it("ignores a horizontal-only or broken delta", () => {
    expect(wheelNotches(0)).toBe(0);
    expect(wheelNotches(Number.NaN)).toBe(0);
  });
});
