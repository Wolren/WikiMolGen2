/**
 * PubChem lookups, straight from the browser.
 *
 * PUG REST sends `Access-Control-Allow-Origin: *`, so no proxy is needed and the
 * compound never touches a server of ours, the page talks to NCBI directly.
 */

import { HttpError, NetworkError, requestBytes as fetchBytes, requestJson } from "./net.js";
import { fetchMetadata, type SourceStatus } from "./sources.js";
import { describeProvenance, fetchCachedStructure, fetchProvenance } from "./structures.js";

const PUG = "https://pubchem.ncbi.nlm.nih.gov/rest/pug";

/**
 * How long one PubChem request may take before the page gives up.
 *
 * `fetch` has no default timeout. Without one, a stalled connection leaves the stage on
 * "Looking up…" with the only way out being a reload.
 */
const REQUEST_TIMEOUT_MS = 12_000;
const RECORD_CACHE_MS = 300_000;

/** PubChem's answer plus the two records the figure needs. */
export interface PubChemResult {
  compound: Compound;
  /** Structure to hand to the renderer, named for its format. */
  structure: { name: string; bytes: Uint8Array };
  /** Flat record for the 2D depiction, or `null` when PubChem has only one kind. */
  depiction: { name: string; bytes: Uint8Array } | null;
  /** Things the user should know about, e.g. a missing 3D record. */
  warnings: string[];
  /**
   * The InChIKey to offer a Colab generation for: set only when PubChem has no 3D
   * record and no predicted structure is cached yet.
   */
  missing3dKey?: string;
}

/** Properties requested in one call; the names are PubChem's, the mapping is ours. */
const PROPERTIES = [
  "Title",
  "IUPACName",
  "MolecularFormula",
  "MolecularWeight",
  "IsomericSMILES",
  "ConnectivitySMILES",
  "InChI",
  "InChIKey",
  "XLogP",
  "TPSA",
  "HBondDonorCount",
  "HBondAcceptorCount",
  "RotatableBondCount",
  "HeavyAtomCount",
  "Charge",
  "ExactMass",
  "MonoisotopicMass",
  "Complexity",
].join(",");

/** Mirrors `wikimolgen2_core::wikitext::Compound`; absent fields are simply not sent. */
export interface Compound {
  cid?: number;
  name?: string;
  iupac_name?: string;
  molecular_formula?: string;
  molecular_weight?: number;
  smiles?: string;
  inchi?: string;
  inchikey?: string;
  synonyms?: string[];
  cas_number?: string;
  xlogp?: number;
  exact_mass?: number;
  monoisotopic_mass?: number;
  tpsa?: number;
  complexity?: number;
  charge?: number;
  h_bond_donors?: number;
  h_bond_acceptors?: number;
  rotatable_bonds?: number;
  heavy_atoms?: number;

  // Identifiers from Wikidata.
  chemspider_id?: string;
  chembl_id?: string;
  chebi_id?: string;
  drugbank_id?: string;
  kegg_id?: string;
  unii?: string;
  pubchem_substance?: string;
  wikidata_qid?: string;

  // Clinical fields from the Wikipedia infobox.
  atc_prefix?: string;
  atc_suffix?: string;
  routes_of_administration?: string;
  legal_status?: string;
  pregnancy_category?: string;
  bioavailability?: string;
  protein_bound?: string;
  metabolism?: string;
  elimination_half_life?: string;
  excretion?: string;
  drug_class?: string;

  // Drug label data from DailyMed or its openFDA fallback.
  dailymed_setid?: string;
  dailymed_labeler?: string;
  dailymed_effective?: string;
}

/** A `Compound` while it is being assembled: keys may be present but undefined. */
type CompoundFields = { [K in keyof Compound]?: Compound[K] | undefined };

export class LookupError extends Error {}

/** The service answered, and it has nothing under that name. */
export class NotFoundError extends LookupError {}

/**
 * Resolve a name, CID or SMILES and fetch the structure records.
 *
 * Metadata is not part of this call: the figure can appear while Wikidata, Wikipedia and
 * the drug label are still answering.
 */
export async function loadCompound(identifier: string): Promise<PubChemResult> {
  const query = identifier.trim();
  if (!query) throw new LookupError("Enter a compound name, CID or SMILES.");

  const properties = await fetchProperties(query);
  const cid = properties.CID as number;
  const warnings: string[] = [];

  // Both records are cheap and independent: the 3D one feeds the viewer, the 2D one feeds
  // the skeletal depiction. Fetching them together keeps a load to one round trip.
  const [synonyms, three, two] = await Promise.all([
    fetchSynonyms(cid),
    requestBytes(`${PUG}/compound/cid/${cid}/record/SDF?record_type=3d`),
    requestBytes(`${PUG}/compound/cid/${cid}/record/SDF?record_type=2d`),
  ]);

  let structure: { name: string; bytes: Uint8Array };
  let missing3dKey: string | undefined;
  const inchikey = asString(properties.InChIKey);
  if (three !== null) {
    structure = { name: `${cid}.sdf`, bytes: three };
  } else {
    // A predicted structure, once made, is a static file, so it is tried before the
    // flat record. Generation is only offered when neither exists.
    const cached = inchikey === undefined ? null : await fetchCachedStructure(inchikey);
    if (cached !== null) {
      structure = { name: `${cid}-predicted.sdf`, bytes: cached };
      const detail =
        inchikey === undefined ? "" : describeProvenance(await fetchProvenance(inchikey));
      warnings.push(
        "PubChem has no 3D record for this compound; showing a cached predicted structure" +
          `${detail === "" ? "" : ` (${detail})`}.`,
      );
    } else if (two !== null) {
      warnings.push("PubChem has no 3D record for this compound; showing its 2D coordinates.");
      structure = { name: `${cid}.sdf`, bytes: two };
      missing3dKey = inchikey;
    } else {
      throw new LookupError("PubChem returned no structure record for this compound.");
    }
  }

  // Built without a `Compound` annotation on purpose: with
  // `exactOptionalPropertyTypes` the literal would be checked against it before
  // `compact` could drop the absent properties.
  const compound = compact({
    cid,
    name: asString(properties.Title) ?? query,
    iupac_name: asString(properties.IUPACName),
    molecular_formula: asString(properties.MolecularFormula),
    molecular_weight: asNumber(properties.MolecularWeight),
    smiles: asString(properties.SMILES) ?? asString(properties.ConnectivitySMILES),
    inchi: asString(properties.InChI),
    inchikey: asString(properties.InChIKey),
    synonyms,
    cas_number: synonyms.find(isCasNumber),
    xlogp: asNumber(properties.XLogP),
    exact_mass: asNumber(properties.ExactMass),
    monoisotopic_mass: asNumber(properties.MonoisotopicMass),
    tpsa: asNumber(properties.TPSA),
    complexity: asNumber(properties.Complexity),
    charge: asNumber(properties.Charge),
    h_bond_donors: asNumber(properties.HBondDonorCount),
    h_bond_acceptors: asNumber(properties.HBondAcceptorCount),
    rotatable_bonds: asNumber(properties.RotatableBondCount),
    heavy_atoms: asNumber(properties.HeavyAtomCount),
  });

  return {
    compound,
    structure,
    depiction: two === null ? null : { name: `${cid}-2d.sdf`, bytes: two },
    warnings,
    ...(missing3dKey === undefined ? {} : { missing3dKey }),
  };
}

/**
 * Add the metadata sources to a loaded compound.
 *
 * PubChem wins where both know a field, because its values are the ones the figure was
 * drawn from. A field only Wikidata or Wikipedia has fills the gap. The caller can render
 * first and call this after, so the image does not wait on three other services.
 */
export async function enrichCompound(
  compound: Compound,
): Promise<{ compound: Compound; sources: SourceStatus[] }> {
  const metadata = await fetchMetadata(compound.name ?? "");
  return {
    compound: compact({ ...metadata.fields, ...compound }),
    sources: metadata.sources,
  };
}

/**
 * Drop keys whose value is `undefined`.
 *
 * PubChem omits properties for some compounds, and `exactOptionalPropertyTypes` forbids
 * assigning `undefined` to an optional field, so the object is written wide and narrowed
 * once. `JSON.stringify` would drop these keys anyway; doing it here keeps the type
 * honest as well.
 */
function compact(source: CompoundFields): Compound {
  return Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined),
  ) as Compound;
}

/**
 * Fetch properties for a name, CID or SMILES.
 *
 * PubChem resolves names itself, so the only ambiguity is SMILES: a string that is
 * neither a number nor a known name is tried as a structure first. The order matters
 * because a SMILES is also a valid "name" and would otherwise 404 slowly.
 */
async function fetchProperties(identifier: string): Promise<Record<string, unknown>> {
  if (/^\d+$/.test(identifier)) {
    return request(`${PUG}/compound/cid/${identifier}/property/${PROPERTIES}/JSON`);
  }

  const asSmiles = await tryCids(identifier);
  if (asSmiles !== null) {
    return request(`${PUG}/compound/cid/${asSmiles}/property/${PROPERTIES}/JSON`);
  }

  let byName: Record<string, unknown> | null;
  try {
    byName = await requestOrNull(
      `${PUG}/compound/name/${encodeURIComponent(identifier)}/property/${PROPERTIES}/JSON`,
      true,
    );
  } catch (error) {
    throw lookupError(error);
  }
  if (byName !== null) {
    const row = propertiesRow(byName);
    if (row === null) throw new LookupError("PubChem returned an unexpected response.");
    return row;
  }

  throw new NotFoundError(`PubChem has no compound for “${identifier}”.`);
}

/** The single row inside PubChem's `PropertyTable` envelope. */
function propertiesRow(json: Record<string, unknown>): Record<string, unknown> | null {
  const table = json.PropertyTable as { Properties?: Record<string, unknown>[] } | undefined;
  return table?.Properties?.[0] ?? null;
}

/** A compact token with bonds, ring digits or element symbols is worth a SMILES call. */
export function looksLikeSmiles(value: string): boolean {
  if (/\s/.test(value)) return false;
  if (/[=#@()[\]\/\\]/.test(value)) return true;
  if (/^[A-Z][a-z]?[A-Z0-9]*$/.test(value)) return true;
  return /^[a-z][a-z0-9]*$/.test(value) && /\d/.test(value);
}

/** Resolve a SMILES string to a CID, or `null` if PubChem does not know it. */
async function tryCids(smiles: string): Promise<string | null> {
  // A structure search is only worth trying for something that looks like a SMILES;
  // otherwise every misspelled name costs a slow round trip.
  if (!looksLikeSmiles(smiles)) return null;
  const json = await requestOrNull(`${PUG}/compound/smiles/${encodeURIComponent(smiles)}/cids/JSON`);
  const cids = (json?.IdentifierList as { CID?: number[] } | undefined)?.CID;
  return cids && cids.length > 0 ? String(cids[0]) : null;
}

async function fetchSynonyms(cid: number): Promise<string[]> {
  const json = await requestOrNull(`${PUG}/compound/cid/${cid}/synonyms/JSON`);
  const information = (json?.InformationList as { Information?: { Synonym?: string[] }[] } | undefined)
    ?.Information;
  const synonyms = information?.[0]?.Synonym ?? [];
  // Twelve is plenty: the infobox shows three, and the rest is for picking a file name.
  return synonyms.filter((entry) => entry.trim().length > 0).slice(0, 12);
}

/** Turn a transport failure into the sentence the status line shows. */
function lookupError(error: unknown): Error {
  if (error instanceof NetworkError) {
    return new LookupError(
      error.timeout
        ? `PubChem did not answer within ${REQUEST_TIMEOUT_MS / 1000} s. Check the connection and try again.`
        : `Could not reach PubChem (${error.message}).`,
    );
  }
  if (error instanceof HttpError) {
    const detail = error.message.replace(/^HTTP \d+: ?/, "");
    return new LookupError(`PubChem request failed (${error.status}). ${detail}`);
  }
  return error instanceof Error ? error : new Error(String(error));
}

async function request(path: string): Promise<Record<string, unknown>> {
  let json: Record<string, unknown>;
  try {
    json = await requestJson<Record<string, unknown>>(path, {
      timeoutMs: REQUEST_TIMEOUT_MS,
      retries: 1,
      cacheMs: RECORD_CACHE_MS,
    });
  } catch (error) {
    throw lookupError(error);
  }
  const properties = propertiesRow(json);
  if (properties === null) throw new LookupError("PubChem returned an unexpected response.");
  return properties;
}

/** A request whose absence is normal, such as a missing synonym list. */
async function requestOrNull(
  path: string,
  strict = false,
): Promise<Record<string, unknown> | null> {
  try {
    return await requestJson<Record<string, unknown>>(path, {
      timeoutMs: REQUEST_TIMEOUT_MS,
      retries: 0,
      cacheMs: RECORD_CACHE_MS,
    });
  } catch (error) {
    // A strict caller only treats a 404 as "absent"; a timeout is not an answer.
    if (strict && !(error instanceof HttpError && error.status === 404)) throw error;
    // A bonus field that timed out is simply absent, like one PubChem does not know.
    return null;
  }
}

async function requestBytes(path: string): Promise<Uint8Array | null> {
  try {
    return await fetchBytes(path, {
      timeoutMs: REQUEST_TIMEOUT_MS,
      retries: 0,
      cacheMs: RECORD_CACHE_MS,
    });
  } catch {
    return null;
  }
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** CAS registry numbers look like `50-78-2`; PubChem only exposes them via synonyms. */
function isCasNumber(value: string): boolean {
  return /^\d{2,7}-\d{2}-\d$/.test(value.trim());
}
