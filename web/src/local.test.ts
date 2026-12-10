import { describe, expect, it } from "vitest";
import { detectFormat, slug, sniffFormat, structureTitle } from "./local.js";

const PDB = [
  "MODEL     1",
  "ATOM      1  N   TYR A   1      14.086   2.324 -28.438  1.00 57.38           N",
  "ENDMDL",
  "END",
].join("\n");

const SDF = [
  "dynorphin_1_32",
  "  Mrv2311 12102611172D",
  "",
  " 32 31  0  0  0  0            999 V2000",
  "    1.0    2.0    3.0 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "M  END",
].join("\n");

describe("detectFormat", () => {
  it("trusts a known extension", () => {
    expect(detectFormat("model.pdb", "anything")).toBe("pdb");
    expect(detectFormat("MOL.MOL", "anything")).toBe("sdf");
  });

  it("falls back to the content for an unknown extension", () => {
    expect(detectFormat("download.txt", PDB)).toBe("pdb");
    expect(detectFormat("download.txt", SDF)).toBe("sdf");
    expect(detectFormat("notes.txt", "hello")).toBeNull();
  });
});

describe("sniffFormat", () => {
  it("recognises a ColabFold-style peptide and a V2000 record", () => {
    expect(sniffFormat(PDB)).toBe("pdb");
    expect(sniffFormat(SDF)).toBe("sdf");
  });

  it("refuses an SDF counts line without M  END", () => {
    expect(sniffFormat(" 32 31  0  0  0  0            999 V2000")).toBeNull();
  });
});

describe("structureTitle", () => {
  it("uses the SDF first line and falls back when it is empty", () => {
    expect(structureTitle(SDF, "x.sdf", "sdf")).toBe("dynorphin_1_32");
    expect(structureTitle("\n\nM  END", "x.sdf", "sdf")).toBe("x");
  });

  it("uses a PDB TITLE record and the file name when there is none", () => {
    expect(structureTitle("TITLE     BIG DYNORPHIN\nATOM", "x.pdb", "pdb")).toBe("BIG DYNORPHIN");
    expect(structureTitle(PDB, "dynorphin_rank1.pdb", "pdb")).toBe("dynorphin_rank1");
  });
});

describe("slug", () => {
  it("keeps dots and dashes and replaces the rest", () => {
    expect(slug("dynorphin (1-32)")).toBe("dynorphin_1-32");
    expect(slug("  ")).toBe("structure");
  });
});
