/**
 * Local structure files: the bytes a user already has, named for the renderer.
 *
 * The renderer picks its parser from the file name, so a local record keeps a name with
 * the right extension. Nothing here touches the network or the page; `lookup.ts` owns the
 * stage.
 */

export type StructureFormat = "pdb" | "sdf";

/** Extensions the file picker accepts, mapped to the format each one parses as. */
const FORMATS: Record<string, StructureFormat> = {
  pdb: "pdb",
  ent: "pdb",
  sdf: "sdf",
  mol: "sdf",
  mdl: "sdf",
};

/** The format of a picked file, from its extension or, failing that, its text. */
export function detectFormat(fileName: string, text: string): StructureFormat | null {
  const extension = fileName.toLowerCase().split(".").pop() ?? "";
  return FORMATS[extension] ?? sniffFormat(text);
}

/**
 * Guess a format from the content.
 *
 * A predicted peptide starts with `MODEL`, a PubChem SDF carries a counts line and
 * `M  END`, so both are recognisable without the name.
 */
export function sniffFormat(text: string): StructureFormat | null {
  const head = text.slice(0, 4096);
  if (/^(HEADER|TITLE|CRYST1|MODEL|ATOM|HETATM|REMARK|COMPND)/m.test(head)) return "pdb";
  if (/V2000|V3000/.test(head) && /M\s+END/.test(text)) return "sdf";
  return null;
}

/**
 * The name a local structure is shown and filed under.
 *
 * An SDF title is its first line; a PDB title is its `TITLE` record, which AlphaFold and
 * ColabFold do not write. The file name is the fallback.
 */
export function structureTitle(text: string, fileName: string, format: StructureFormat): string {
  const fallback = fileName.replace(/\.[^.]+$/, "") || "structure";
  if (format === "sdf") {
    const first = (text.split(/\r?\n/, 1)[0] ?? "").trim();
    return first === "" ? fallback : first;
  }
  const match = /^TITLE\s+(.+)$/m.exec(text);
  const title = match?.[1]?.trim() ?? "";
  return title === "" ? fallback : title;
}

/** A file-name-safe version of a structure title, for the renderer's record name. */
export function slug(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned === "" ? "structure" : cleaned.slice(0, 80);
}
