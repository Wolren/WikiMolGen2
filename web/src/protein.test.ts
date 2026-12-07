import { describe, expect, it } from "vitest";
import { pdbIdOf, pdbSearchQuery } from "./protein.js";

describe("pdbIdOf", () => {
  it("takes a PDB ID and refuses a CID or a name", () => {
    expect(pdbIdOf("1crn")).toBe("1CRN");
    expect(pdbIdOf("pdb: 4hhb")).toBe("4HHB");
    expect(pdbIdOf("2244")).toBeNull();
    expect(pdbIdOf("aspirin")).toBeNull();
  });
});

describe("pdbSearchQuery", () => {
  it("asks for entries with the requested rows", () => {
    const body = JSON.parse(pdbSearchQuery("ubiquitin", 5)) as {
      query: { parameters: { value: string } };
      return_type: string;
      request_options: { paginate: { rows: number } };
    };
    expect(body.query.parameters.value).toBe("ubiquitin");
    expect(body.return_type).toBe("entry");
    expect(body.request_options.paginate.rows).toBe(5);
  });
});
