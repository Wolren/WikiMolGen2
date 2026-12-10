/**
 * Predicted structures for molecules PubChem cannot serve in 3D.
 *
 * A generated structure is kept as a static file beside the app, so the expensive
 * prediction runs once. Generation goes through an optional structure service, never the
 * page itself: the Colab OAuth scope is not grantable to a third-party web client, so the
 * page can only ask a service that holds the Google account.
 */

const RAW_API = import.meta.env.VITE_STRUCTURE_API as string | undefined;

/** Base URL of the structure service, without a trailing slash, or empty. */
export const STRUCTURE_API = (RAW_API ?? "").trim().replace(/\/+$/, "");

/** Whether this deployment has a service to ask for a new structure. */
export function generationAvailable(): boolean {
  return STRUCTURE_API !== "";
}

/** The static file a structure is cached at, beside the app. */
export function structureUrl(inchikey: string, base?: string): string {
  // The unit tests run without a DOM; there the base only has to be absolute.
  const root = base ?? (typeof document === "undefined" ? "http://localhost/" : document.baseURI);
  return new URL(`structures/${inchikey}.pdb`, root).toString();
}

/** A generation request: what the service needs to rebuild the structure. */
export interface GenerationRequest {
  key: string;
  smiles?: string;
  cid?: number;
  name?: string;
}

/** `started` runs a job, `busy` means one is running, `cached` means the file exists. */
export type GenerationState = "started" | "busy" | "cached";

export class StructureServiceError extends Error {}

/**
 * Read a cached structure, or `null`.
 *
 * A missing file is the normal answer, not an error: most compounds have a PubChem 3D
 * record and never reach this path.
 */
export async function fetchCachedStructure(inchikey: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(structureUrl(inchikey), { cache: "no-cache" });
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length > 0 ? bytes : null;
  } catch {
    return null;
  }
}

/** Ask the structure service to generate a structure. One job runs at a time. */
export async function requestGeneration(request: GenerationRequest): Promise<GenerationState> {
  if (!generationAvailable()) {
    throw new StructureServiceError("No structure service is configured for this deployment.");
  }
  let response: Response;
  try {
    response = await fetch(`${STRUCTURE_API}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    });
  } catch {
    throw new StructureServiceError("Could not reach the structure service.");
  }
  if (response.status === 409) return "busy";
  if (!response.ok) {
    throw new StructureServiceError(`The structure service answered ${response.status}.`);
  }
  const json = (await response.json()) as { status?: string };
  return json.status === "cached" ? "cached" : "started";
}

/** Read a structure the service has finished, or `null` while it is still running. */
export async function fetchGeneratedStructure(inchikey: string): Promise<Uint8Array | null> {
  if (!generationAvailable()) return null;
  try {
    const response = await fetch(`${STRUCTURE_API}/structures/${inchikey}.pdb`, {
      cache: "no-cache",
    });
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length > 0 ? bytes : null;
  } catch {
    return null;
  }
}

/** Wait for a running job to write its file. Resolves `null` on timeout. */
export async function waitForStructure(
  inchikey: string,
  options: { intervalMs?: number; timeoutMs?: number; onTick?: (elapsedMs: number) => void } = {},
): Promise<Uint8Array | null> {
  const intervalMs = options.intervalMs ?? 5_000;
  const timeoutMs = options.timeoutMs ?? 15 * 60_000;
  const started = Date.now();
  for (;;) {
    const bytes = await fetchGeneratedStructure(inchikey);
    if (bytes !== null) return bytes;
    const elapsed = Date.now() - started;
    if (elapsed > timeoutMs) return null;
    options.onTick?.(elapsed);
    await new Promise((done) => setTimeout(done, intervalMs));
  }
}
