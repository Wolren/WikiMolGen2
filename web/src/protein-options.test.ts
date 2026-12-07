import { describe, expect, it } from "vitest";
import { DEFAULT_PROTEIN_OPTIONS, parseProteinOptions } from "./protein-options.js";

describe("parseProteinOptions", () => {
  it("falls back to the defaults for a missing or broken payload", () => {
    expect(parseProteinOptions(null)).toEqual(DEFAULT_PROTEIN_OPTIONS);
    expect(parseProteinOptions("{oops")).toEqual(DEFAULT_PROTEIN_OPTIONS);
    expect(parseProteinOptions("[]")).toEqual(DEFAULT_PROTEIN_OPTIONS);
  });

  it("keeps the switches that are booleans", () => {
    expect(
      parseProteinOptions(JSON.stringify({ ligand: true, water: true, residueLabels: true })),
    ).toEqual({ ligand: true, water: true, residueLabels: true });
  });

  it("ignores values of the wrong type", () => {
    expect(parseProteinOptions(JSON.stringify({ ligand: "yes", water: 0 }))).toEqual(
      DEFAULT_PROTEIN_OPTIONS,
    );
  });

  it("ignores the retired cartoon-shape switches", () => {
    // A stored payload from the build that sent `cartoon_fancy_helices` must still load.
    expect(
      parseProteinOptions(JSON.stringify({ ligand: true, fancyHelices: true, flatSheets: true })),
    ).toEqual({ ...DEFAULT_PROTEIN_OPTIONS, ligand: true });
  });
});
