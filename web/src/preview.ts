/**
 * A rendered preview of the generated chembox and drug infobox.
 *
 * The parser reads the generator output back into titled sections.
 * The renderer lays those sections out as a Wikipedia-style table.
 * Section bars on a chembox carry the template header colour.
 */

/** One label and value line in a preview box. */
export interface PreviewRow {
  label: string;
  value: string;
}

/** One headed group of rows in a preview box. */
export interface PreviewSection {
  heading: string;
  rows: PreviewRow[];
}

/** A parsed chembox or drug infobox with display text throughout. */
export interface PreviewBox {
  kind: "chembox" | "drugbox";
  title: string;
  image: string;
  /** Molecule images supplied by the caller, 2D before 3D. */
  images: PreviewImage[];
  intro: PreviewRow[];
  sections: PreviewSection[];
}

/** One molecule image for a preview, with its file name caption. */
export interface PreviewImage {
  /** Inline 2D drawing markup. */
  svg?: string;
  /** Object URL of a captured 3D frame. */
  url?: string;
  /** File name the generated figure carries. */
  caption: string;
}

/** Row under construction, keeping the wikitext parameter name. */
interface RawRow extends PreviewRow {
  name: string;
}

/** Display labels for chembox parameters the generator emits. */
const CHEMBOX_LABELS: Record<string, string> = {
  CASNo: "CAS number",
  PubChem: "PubChem CID",
  PubChemSubstance: "PubChem Substance ID",
  ChemSpiderID: "ChemSpider ID",
  ChEBI: "ChEBI",
  ChEMBL: "ChEMBL",
  DrugBank: "DrugBank ID",
  KEGG: "KEGG ID",
  UNII: "UNII",
  SMILES: "SMILES",
  StdInChI: "InChI",
  StdInChIKey: "InChIKey",
  Formula: "Molecular formula",
  MolarMass: "Molar mass",
  Appearance: "Appearance",
  Density: "Density",
  MeltingPt: "Melting point",
  BoilingPt: "Boiling point",
  Solubility: "Solubility",
  LogP: "log P",
  FlashPt: "Flash point",
  GHSPictograms: "GHS pictograms",
  GHSSignalWord: "GHS signal word",
  HPhrases: "Hazard statements",
  PPhrases: "Precautionary statements",
  ATCCodePrefix: "ATC code",
  Drug_class: "Drug class",
  AdminRoutes: "Routes of administration",
  Bioavail: "Bioavailability",
  ProteinBound: "Protein binding",
  Metabolism: "Metabolism",
  HalfLife: "Elimination half-life",
  Excretion: "Excretion",
  Legal_status: "Legal status",
  IUPACName: "IUPAC name",
  OtherNames: "Other names",
};

/** Display labels for drug infobox parameters the generator emits. */
const DRUGBOX_LABELS: Record<string, string> = {
  tradename: "Trade names",
  pregnancy_category: "Pregnancy category",
  routes_of_administration: "Routes of administration",
  class: "Drug class",
  ATC_prefix: "ATC code",
  legal_status: "Legal status",
  bioavailability: "Bioavailability",
  protein_bound: "Protein binding",
  metabolism: "Metabolism",
  "elimination_half-life": "Elimination half-life",
  excretion: "Excretion",
  CAS_number: "CAS number",
  PubChem: "PubChem CID",
  PubChemSubstance: "PubChem Substance ID",
  ChemSpiderID: "ChemSpider ID",
  ChEMBL: "ChEMBL",
  ChEBI: "ChEBI",
  DrugBank: "DrugBank ID",
  UNII: "UNII",
  synonyms: "Synonyms",
  SMILES: "SMILES",
  StdInChI: "InChI",
  StdInChIKey: "InChIKey",
  IUPAC_name: "IUPAC name",
  chemical_formula: "Formula",
  molecular_weight: "Molar mass",
};

/** Plain text for one template call inside a value. */
function templateText(inner: string): string {
  const parts = inner.split("|");
  const name = (parts[0] ?? "").trim();
  const args = parts.slice(1).map((part) => {
    const eq = part.indexOf("=");
    return (eq === -1 ? part : part.slice(eq + 1)).trim();
  });
  if (name === "H-phrases") return args.map((arg) => `H${arg}`).join(", ");
  if (name === "P-phrases") return args.map((arg) => `P${arg}`).join(", ");
  if (name === "GHS") return args.map((arg) => `GHS${arg}`).join(", ");
  return args.join(", ") || name;
}

/** Display text for one raw wikitext value. */
function cleanValue(raw: string): string {
  let text = raw.replaceAll("{{!}}", "|");
  text = text.replace(/&#(\d+);/g, (_all, code: string) => String.fromCharCode(Number(code)));
  text = text.replace(/<!--[\s\S]*?-->/g, " ");
  text = text.replace(/\{\{([^{}]*)\}\}/g, (_all, inner: string) => templateText(inner));
  text = text.replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, "$1");
  text = text.replace(/\[(?:https?:\/\/\S+)(?:\s+([^\]]*))?\]/g, "$1");
  text = text.replace(/'{2,}/g, "");
  return text.replace(/\s+/g, " ").trim();
}

/** A readable label for a parameter outside the label maps. */
function fallbackLabel(name: string): string {
  const spaced = name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Display label for one parameter in one box kind. */
function labelFor(kind: PreviewBox["kind"], name: string): string {
  const labels = kind === "chembox" ? CHEMBOX_LABELS : DRUGBOX_LABELS;
  return labels[name] ?? fallbackLabel(name);
}

/** Strip construction fields from finished sections. */
function finishSections(raw: { heading: string; rows: RawRow[] }[]): PreviewSection[] {
  const sections: PreviewSection[] = [];
  for (const section of raw) {
    const hasFormula = section.rows.some(
      (row) => row.label === "Molecular formula" || row.label === "Formula",
    );
    const rows = section.rows
      .filter((row) => !(hasFormula && ELEMENT.test(row.name)))
      .map(({ label, value }) => ({ label, value }));
    if (rows.length > 0) sections.push({ heading: section.heading, rows });
  }
  return sections;
}

/** Element symbol parameter names, matched against the first 118 symbols. */
const ELEMENT =
  /^(?:H|He|Li|Be|B|C|N|O|F|Ne|Na|Mg|Al|Si|P|S|Cl|Ar|K|Ca|Sc|Ti|V|Cr|Mn|Fe|Co|Ni|Cu|Zn|Ga|Ge|As|Se|Br|Kr|Rb|Sr|Y|Zr|Nb|Mo|Tc|Ru|Rh|Pd|Ag|Cd|In|Sn|Sb|Te|I|Xe|Cs|Ba|La|Ce|Pr|Nd|Pm|Sm|Eu|Gd|Tb|Dy|Ho|Er|Tm|Yb|Lu|Hf|Ta|W|Re|Os|Ir|Pt|Au|Hg|Tl|Pb|Bi|Po|At|Rn|Fr|Ra|Ac|Th|Pa|U|Np|Pu|Am|Cm|Bk|Cf|Es|Fm|Md|No|Lr|Rf|Db|Sg|Bh|Hs|Mt|Ds|Rg|Cn|Nh|Fl|Mc|Lv|Ts|Og)$/;

/** Parse generated wikitext into a preview box, or `null` for other text. */
export function parseBoxPreview(text: string, title: string): PreviewBox | null {
  const lines = text.split("\n");
  const first = lines.find((line) => line.trim() !== "") ?? "";
  const kind: PreviewBox["kind"] | null = first.includes("Infobox drug")
    ? "drugbox"
    : first.includes("Chembox")
      ? "chembox"
      : null;
  if (kind === null) return null;

  const box: PreviewBox = { kind, title: title.trim(), image: "", images: [], intro: [], sections: [] };
  const rawIntro: RawRow[] = [];
  const rawSections: { heading: string; rows: RawRow[] }[] = [];
  let current: { heading: string; rows: RawRow[] } | null = null;
  const target = (): RawRow[] => current?.rows ?? rawIntro;

  for (const line of lines) {
    const comment = /^<!--\s*(.+?)\s*-->$/.exec(line);
    if (comment !== null && kind === "drugbox") {
      current = { heading: cleanValue(comment[1] ?? ""), rows: [] };
      rawSections.push(current);
      continue;
    }
    const param = /^\s*\|\s*([^=|]+?)\s*=\s*(.*)$/.exec(line);
    if (param === null) continue;
    const name = (param[1] ?? "").trim();
    const value = cleanValue(param[2] ?? "");
    if (value === "") continue;

    if (kind === "chembox" && /^Section\d+$/.test(name)) {
      const called = /^\{\{\s*(?:Chembox\s+)?([^{}|]+)/.exec(param[2] ?? "");
      current = { heading: cleanValue(called?.[1] ?? "Section"), rows: [] };
      rawSections.push(current);
      continue;
    }
    if (name === "ImageFile" || name === "image") {
      box.image = value;
      continue;
    }
    if (current === null && kind === "chembox" && name !== "IUPACName" && name !== "OtherNames") {
      continue;
    }
    if (current === null && kind === "drugbox" && (name === "image_class" || name === "width")) {
      continue;
    }
    if (name === "ATC_suffix" || name === "ATCCodeSuffix") {
      const atc = target().find((row) => row.label === "ATC code");
      if (atc !== undefined) {
        atc.value += value;
        continue;
      }
    }
    if (kind === "drugbox" && name === "StdInChIKey") {
      const inchi = target().find((row) => row.label === "InChI");
      if (inchi !== undefined) {
        inchi.value += ` ${value}`;
        continue;
      }
    }
    target().push({ name, label: labelFor(kind, name), value });
  }
  box.intro = rawIntro.map(({ label, value }) => ({ label, value }));
  box.sections = finishSections(rawSections);
  return box;
}

/** One full-width centred row in a preview table. */
function wideRow(table: HTMLTableElement, text: string, cls: string): void {
  const row = table.insertRow();
  const cell = row.insertCell();
  cell.colSpan = 2;
  cell.className = cls;
  cell.textContent = text;
}

/** One label and value row in a preview table. */
function dataRow(table: HTMLTableElement, row: PreviewRow): void {
  const line = table.insertRow();
  const label = document.createElement("th");
  label.scope = "row";
  label.className = "wp-label";
  label.textContent = row.label;
  line.append(label);
  const value = line.insertCell();
  value.className = "wp-value";
  value.textContent = row.value;
}

/** Lay one parsed box out as a Wikipedia-style table in the host. */
export function renderPreview(host: HTMLElement, box: PreviewBox | null): void {
  host.replaceChildren();
  if (box === null) return;
  const table = document.createElement("table");
  table.className = `wiki-preview wiki-preview--${box.kind}`;
  wideRow(table, box.title === "" ? (box.kind === "chembox" ? "Chembox" : "Infobox drug") : box.title, "wp-title");
  if (box.image !== "" || box.images.length > 0) {
    const row = table.insertRow();
    const cell = row.insertCell();
    cell.colSpan = 2;
    cell.className = "wp-image";
    for (const image of box.images) {
      if (image.svg !== undefined) {
        const holder = document.createElement("div");
        holder.className = "wp-image-art";
        holder.innerHTML = image.svg;
        cell.append(holder);
      } else if (image.url !== undefined) {
        const img = document.createElement("img");
        img.className = "wp-image-art";
        img.src = image.url;
        img.alt = image.caption;
        cell.append(img);
      }
      if (image.caption !== "") {
        const caption = document.createElement("div");
        caption.className = "wp-image-name";
        caption.textContent = image.caption;
        cell.append(caption);
      }
    }
    if (box.images.length === 0 && box.image !== "") {
      const caption = document.createElement("div");
      caption.className = "wp-image-name";
      caption.textContent = box.image;
      cell.append(caption);
    }
  }
  for (const row of box.intro) dataRow(table, row);
  for (const section of box.sections) {
    wideRow(table, section.heading, "wp-section");
    for (const row of section.rows) dataRow(table, row);
  }
  if (box.kind === "chembox") {
    wideRow(
      table,
      "Except where otherwise noted, data are given for materials in their standard state (at 25 °C [77 °F], 100 kPa).",
      "wp-footer",
    );
  }
  host.append(table);
}
