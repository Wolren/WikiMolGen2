import { describe, expect, it } from "vitest";
import { parseBoxPreview } from "./preview.js";

const DRUGBOX = [
  "{{Infobox drug",
  "| image = Aspirin-3D.png",
  "| image_class = skin-invert-image",
  "| width = 200px",
  "",
  "<!-- Clinical data -->",
  "| tradename = Aspirin",
  "| ATC_prefix = A01",
  "| ATC_suffix = AD05",
  "",
  "<!-- Chemical data -->",
  "| chemical_formula = C9H8O4",
  "| C = 9",
  "| H = 8",
  "| molecular_weight = 180.16 g/mol",
  "}}",
].join("\n");

const CHEMBOX = [
  "{{Chembox",
  "| ImageFile = Aspirin-2D.png",
  "| ImageSize = 225px",
  "| IUPACName = 2-acetoxybenzoic acid",
  "|Section1={{Chembox Identifiers",
  "| CASNo = 50-78-2",
  "| PubChem = 2244",
  "}}",
  "|Section2={{Chembox Properties",
  "| Formula = C9H8O4",
  "| Appearance = White crystals",
  "| MolarMass = 180.16 g/mol",
  "| LogP = 1.2",
  "}}",
  "|Section5={{Chembox Pharmacology",
  "| Bioavail = 80-100%",
  "| ATCCodePrefix = A01",
  "| ATCCodeSuffix = AD05",
  "}}",
  "|Section6={{Chembox Hazards",
  "| GHSPictograms = GHS05GHS07",
  "| HPhrases = {{H-phrases|302|319}}",
  "| PPhrases = {{P-phrases|305}}",
  "}}",
  "}}",
].join("\n");

describe("parseBoxPreview", () => {
  it("reads a drugbox into titled sections", () => {
    const box = parseBoxPreview(DRUGBOX, "Aspirin");
    expect(box?.kind).toBe("drugbox");
    expect(box?.title).toBe("Aspirin");
    expect(box?.image).toBe("Aspirin-3D.png");
    expect(box?.sections.map((section) => section.heading)).toEqual([
      "Clinical data",
      "Chemical data",
    ]);
  });

  it("merges the ATC prefix and suffix into one row", () => {
    const box = parseBoxPreview(DRUGBOX, "Aspirin");
    const clinical = box?.sections[0];
    expect(clinical?.rows).toContainEqual({ label: "ATC code", value: "A01AD05" });
  });

  it("merges the InChI key into the drugbox InChI row", () => {
    const text = DRUGBOX.replace(
      "| molecular_weight = 180.16 g/mol",
      "| StdInChI = InChI=1S/C9H8O4\n| StdInChIKey = BSYNRYMUTXBXSQ-UHFFFAOYSA-N\n| molecular_weight = 180.16 g/mol",
    );
    const box = parseBoxPreview(text, "Aspirin");
    const chemical = box?.sections[1];
    expect(chemical?.rows).toContainEqual({
      label: "InChI",
      value: "InChI=1S/C9H8O4 BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
    });
    expect(chemical?.rows.some((row) => row.label === "InChIKey")).toBe(false);
  });

  it("drops element count rows beside a formula row", () => {
    const box = parseBoxPreview(DRUGBOX, "Aspirin");
    const chemical = box?.sections[1];
    expect(chemical?.rows).toEqual([
      { label: "Formula", value: "C9H8O4" },
      { label: "Molar mass", value: "180.16 g/mol" },
    ]);
  });

  it("reads chembox sections and introductory names", () => {
    const box = parseBoxPreview(CHEMBOX, "Aspirin");
    expect(box?.kind).toBe("chembox");
    expect(box?.image).toBe("Aspirin-2D.png");
    expect(box?.images).toEqual([]);
    expect(box?.intro).toEqual([{ label: "IUPAC name", value: "2-acetoxybenzoic acid" }]);
    expect(box?.sections.map((section) => section.heading)).toEqual([
      "Identifiers",
      "Properties",
      "Pharmacology",
      "Hazards",
    ]);
    expect(box?.sections[0]?.rows).toContainEqual({
      label: "CAS number",
      value: "50-78-2",
    });
    expect(box?.sections[1]?.rows.map((row) => row.label)).toEqual([
      "Molecular formula",
      "Molar mass",
      "Appearance",
      "log P",
    ]);
    expect(box?.sections[2]?.rows).toEqual([
      { label: "ATC code", value: "A01AD05" },
      { label: "Pharmacokinetics", value: "", subheader: true },
      { label: "Bioavailability", value: "80-100%" },
    ]);
  });

  it("expands hazard phrase templates into statement codes", () => {
    const box = parseBoxPreview(CHEMBOX, "Aspirin");
    const hazards = box?.sections[3];
    expect(hazards?.rows).toContainEqual({
      label: "Pictograms",
      value: "GHS05 GHS07",
    });
    expect(hazards?.rows).toContainEqual({
      label: "Hazard statements",
      value: "H302, H319",
    });
    expect(hazards?.rows).toContainEqual({
      label: "Precautionary statements",
      value: "P305",
    });
  });

  it("decodes escapes and wiki links in values", () => {
    const box = parseBoxPreview(
      "{{Chembox\n| IUPACName = acid {{!}} &#91;x&#93; [[Acid|acids]]\n|Section1={{Chembox Identifiers\n| CASNo = 50-78-2\n}}",
      "",
    );
    expect(box?.intro).toEqual([{ label: "IUPAC name", value: "acid | [x] acids" }]);
  });

  it("returns null outside the two box templates", () => {
    expect(parseBoxPreview("plain text", "Aspirin")).toBeNull();
    expect(parseBoxPreview("", "Aspirin")).toBeNull();
  });

  it("moves drugbox structure strings into Chemical data", () => {
    const text = [
      "{{Infobox drug",
      "| image = Aspirin-3D.png",
      "<!-- Identifiers -->",
      "| CAS_number = 50-78-2",
      "| SMILES = CC(=O)OC1=CC=CC=C1C(=O)O",
      "| StdInChI = InChI=1S/C9H8O4",
      "| StdInChIKey = BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      "<!-- Chemical data -->",
      "| chemical_formula = C9H8O4",
      "}}",
    ].join("\n");
    const box = parseBoxPreview(text, "Aspirin");
    const identifiers = box?.sections.find((section) => section.heading === "Identifiers");
    const chemical = box?.sections.find((section) => section.heading === "Chemical data");
    expect(identifiers?.rows).toEqual([{ label: "CAS number", value: "50-78-2" }]);
    expect(chemical?.rows).toContainEqual({
      label: "SMILES",
      value: "CC(=O)OC1=CC=CC=C1C(=O)O",
    });
    expect(chemical?.rows).toContainEqual({
      label: "InChI",
      value: "InChI=1S/C9H8O4 BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
    });
  });
});
