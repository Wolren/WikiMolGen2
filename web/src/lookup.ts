/**
 * Lookup: a compound from PubChem or a PDB entry from RCSB, loaded into the stage.
 *
 * The markup half works without a renderer, so a failed viewer must not take the lookup
 * down with it. The newest load owns the page, and an older answer must not overwrite it.
 */

import { looksJson, proteinLooksJson } from "../pkg/wikimolgen2_wasm.js";
import { appliedLook, syncAppearance } from "./appearance.js";
import { exactProtein } from "./catalogue.js";
import { cloneLook, describe, dom, setBusy, setStatus, state, type Look } from "./context.js";
import { renderLooks } from "./looks.js";
import { applyOrientation } from "./orientation.js";
import { refreshOutput } from "./output.js";
import { detectFormat, slug, structureTitle } from "./local.js";
import {
  enrichCompound,
  loadCompound,
  LookupError,
  looksLikeSmiles,
  NotFoundError,
  type Compound,
} from "./pubchem.js";
import { ProteinError, loadProtein, pdbIdOf, searchPdbByName, type ProteinRecord } from "./protein.js";
import type { GenerationRequest } from "./structures.js";
import { addRecent, loadRecent, saveRecent, type RecentFigure } from "./recent.js";
import { applyMode, showMode } from "./view.js";

/** Structure-service module chunk, fetched on the first generation offer. */
type StructuresModule = typeof import("./structures.js");
let structuresPromise: Promise<StructuresModule> | null = null;
let structuresModule: StructuresModule | null = null;

/** Load the structure-service module once per session. */
function loadStructures(): Promise<StructuresModule> {
  structuresPromise ??= import("./structures.js").then((mod) => {
    structuresModule = mod;
    return mod;
  });
  return structuresPromise;
}

/** The newest load owns the page; an older answer must not overwrite it. */
let loadToken = 0;

/** The last few figures, newest first; the strip under the status line shows them. */
let recent: RecentFigure[] = loadRecent();

/** Draw the recent strip, or hide it when there is nothing to reopen. */
function renderRecent(): void {
  dom.recentFigures.hidden = recent.length === 0;
  dom.recentFigures.replaceChildren(
    ...recent.map((entry) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = entry.label;
      button.title = `Open ${entry.label}`;
      button.dataset.identifier = entry.identifier;
      return button;
    }),
  );
}

function rememberRecent(entry: RecentFigure): void {
  recent = addRecent(recent, entry);
  saveRecent(recent);
  renderRecent();
}

dom.recentFigures.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest("button");
  const identifier = button?.dataset.identifier ?? "";
  if (identifier === "") return;
  dom.identifier.value = identifier;
  void loadFromInput();
});

renderRecent();

/** Put the lookup in the URL, so a figure can be linked and reopened. */
function rememberQuery(identifier: string): void {
  try {
    const url = new URL(location.href);
    url.searchParams.set("q", identifier);
    history.replaceState(null, "", url);
  } catch {
    // A blocked history API only means the URL does not follow the lookup.
  }
}

/**
 * Bring the figure into view after a load on a stacked layout.
 *
 * In one column the controls come first, so the result is a screen below the button that
 * produced it. Only the narrow layout scrolls; on the two-column layout nothing moves.
 */
function revealFigure(): void {
  if (!window.matchMedia("(max-width: 1100px)").matches) return;
  // The stage holds both views, so the scroll works in the 2D mode as well.
  const stage = dom.viewerHost.closest(".stage");
  stage?.scrollIntoView({ block: "center" });
}

dom.form.addEventListener("submit", (event) => {
  event.preventDefault();
  void loadFromInput();
});

dom.structureFile.addEventListener("change", () => {
  const file = dom.structureFile.files?.[0];
  // Clearing the value lets the same file be picked again after a failed parse.
  dom.structureFile.value = "";
  if (file !== undefined) void loadLocalFile(file);
});

/** The structure the generate row would rebuild, or null when the row is hidden. */
let generationTarget: { key: string; request: GenerationRequest } | null = null;
/** One request at a time from this page; the service also refuses a second job. */
let generating = false;

dom.generateButton.addEventListener("click", () => {
  if (generationTarget === null || generating) return;
  void generateStructure(generationTarget);
});

export async function loadFromInput(): Promise<void> {
  const identifier = dom.identifier.value.trim();
  if (identifier === "") {
    dom.identifier.focus();
    return;
  }

  const token = ++loadToken;
  // A PDB ID, or a protein name the local index knows exactly.
  const pdb = pdbIdOf(identifier) ?? exactProtein(identifier)?.id ?? null;
  if (pdb !== null) {
    await loadProteinInput(pdb, token);
    return;
  }

  setBusy(true, "Looking up…");
  const started = performance.now();
  try {
    const result = await loadCompound(identifier);
    if (token !== loadToken) return;

    const wasProtein = state.protein !== null;
    state.compound = result.compound;
    state.compoundJson = JSON.stringify(result.compound);
    // A compound load leaves the protein mode; a compound look the user chose stays.
    if (wasProtein) {
      state.protein = null;
      state.looks = JSON.parse(looksJson()) as Look[];
    }
    if (wasProtein || state.look === null || !state.looks.some((look) => look.id === state.look?.id)) {
      state.look = state.looks[0] === undefined ? null : cloneLook(state.looks[0]);
    }

    // The markup works without a GPU, so a failed renderer must not take the lookup down.
    if (state.viewer !== null) {
      setBusy(true, "Drawing…");
      await state.viewer.loadStructure(result.structure.name, result.structure.bytes);
      await state.viewer.setProteinOptions(null);
      if (token !== loadToken) return;
      setBusy(true, "Colouring…");
      if (state.look !== null) await state.viewer.applyLook(appliedLook() ?? state.look);
      if (token !== loadToken) return;
      setBusy(true, "Framing…");
      await applyOrientation(state.viewer);
      if (token !== loadToken) return;
      dom.exportButton.disabled = false;
    }

    // The 7.39 MB RDKit engine loads on the first 2D open, so the flat record waits here.
    state.depictionSource = result.depiction;
    state.depiction = null;
    dom.mode2d.disabled = result.depiction === null;
    if (result.depiction === null) {
      result.warnings.push("PubChem has no flat record for this compound, so 2D is unavailable.");
    }
    if (state.mode === "2d" && result.depiction === null) state.mode = "3d";

    renderLooks();
    syncAppearance();
    refreshOutput();
    const seconds = (performance.now() - started) / 1000;
    const loadedName = state.compound?.name ?? identifier;
    rememberRecent({
      identifier,
      kind: state.mode === "2d" ? "two_d" : "three_d",
      label: loadedName,
    });
    // The status line under the figure is the one place a user reads.
    const warnings = result.warnings.length === 0 ? "" : ` ${result.warnings.join(" ")}`;
    setStatus(`Loaded ${loadedName} in ${seconds.toFixed(2)} s.${warnings}`);
    rememberQuery(identifier);
    // The field is no longer the thing to type into; shortcuts should work now.
    dom.identifier.blur();

    // The figure is on the stage; the other sources only add markup fields after it.
    void enrichCompound(result.compound)
      .then(({ compound }) => {
        if (token !== loadToken) return;
        state.compound = compound;
        state.compoundJson = JSON.stringify(compound);
        refreshOutput();
      })
      .catch(() => {
        // Metadata is a bonus; a failed source must not mark the load as failed.
      });

    // A 2D open after a load rebuilds; the first open keeps the overlay until the SVG exists.
    if (state.mode === "2d" && state.depictionSource !== null) {
      await showMode("2d");
    } else {
      applyMode();
    }
    offerGeneration(result.missing3dKey, result.compound);
    revealFigure();
  } catch (error) {
    if (token !== loadToken) return;
    // A name PubChem does not know may be a protein: ask the PDB before giving up.
    if (error instanceof NotFoundError && !looksLikeSmiles(identifier)) {
      const proteinId = await searchPdbByName(identifier);
      if (token !== loadToken) return;
      if (proteinId !== null) {
        await loadProteinInput(proteinId, token);
        return;
      }
    }
    if (error instanceof LookupError) {
      setStatus(error.message, true);
    } else {
      setStatus(`Could not load the compound: ${describe(error)}`, true);
    }
  } finally {
    if (token === loadToken) setBusy(false);
  }
}

/** Resolve after `count` painted frames, so a timing claim includes the first image. */
function nextFrames(count: number): Promise<void> {
  return new Promise((resolve) => {
    let left = count;
    const step = (): void => {
      left -= 1;
      if (left <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/**
 * Fetch a PDB entry and show it as a cartoon coloured by secondary structure.
 *
 * The timer covers the fetch, the parse, the first styled frame and one more frame. That
 * is the interval a user waits for an image, not just for a parse.
 */
async function loadProteinInput(id: string, token: number): Promise<void> {
  if (state.viewer === null) {
    setStatus("The 3D viewer is not available, so a protein cartoon cannot be drawn.", true);
    return;
  }
  hideGeneration();
  setBusy(true, `Fetching PDB ${id}…`);
  dom.exportButton.disabled = true;
  const started = performance.now();
  try {
    const record = await loadProtein(id);
    if (token !== loadToken) return;
    await showProtein(record, id, token, started, true);
  } catch (error) {
    if (token !== loadToken) return;
    if (error instanceof ProteinError) setStatus(error.message, true);
    else setStatus(`Could not load ${id}: ${describe(error)}`, true);
    // The previous figure may still own the stage, so the toolbar follows the state.
    applyMode();
  } finally {
    if (token === loadToken) setBusy(false);
  }
}

/**
 * Draw one PDB record on the stage.
 *
 * `started` is when the user's action began, so a fetch is included in the reported time.
 * `remember` is off for a local file: a recent chip reopens an identifier, and a local
 * file has none.
 */
async function showProtein(
  record: ProteinRecord,
  label: string,
  token: number,
  started: number,
  remember: boolean,
): Promise<void> {
  const viewer = state.viewer;
  if (viewer === null) return;
  const fetched = performance.now();
  setBusy(true, `Building ${label}…`);
  const atoms = await viewer.loadStructure(record.name, record.bytes);
  await viewer.setProteinOptions(state.proteinOptions);
  if (token !== loadToken) return;
  const parsed = performance.now();
  state.looks = JSON.parse(proteinLooksJson()) as Look[];
  state.look = state.looks[0] === undefined ? null : cloneLook(state.looks[0]);
  if (state.look !== null) await viewer.applyLook(state.look);
  const styled = performance.now();
  await applyOrientation(viewer);
  await nextFrames(2);
  if (token !== loadToken) return;
  const drawn = performance.now();
  const seconds = (drawn - started) / 1000;
  const sequence = viewer.sequenceSummary();

  state.protein = { id: label, atoms, residues: sequence.residues, chains: sequence.chains, seconds };
  state.compound = { name: label, synonyms: [label] };
  state.compoundJson = JSON.stringify(state.compound);
  state.depictionSource = null;
  state.depiction = null;
  state.mode = "3d";
  dom.mode2d.disabled = true;
  if (remember) {
    rememberRecent({ identifier: label, kind: "protein", label });
    rememberQuery(label);
  }

  renderLooks();
  syncAppearance();
  applyMode();
  revealFigure();
  dom.exportButton.disabled = false;
  dom.identifier.blur();
  setStatus(
    `Loaded ${label}: ${atoms} atoms, ${sequence.residues} residues in ${seconds.toFixed(2)} s ` +
      `(fetch ${((fetched - started) / 1000).toFixed(2)}, load ${((parsed - fetched) / 1000).toFixed(2)}, ` +
      `style ${((styled - parsed) / 1000).toFixed(2)}, draw ${((drawn - styled) / 1000).toFixed(2)}).`,
  );
}

/** Show a structure file the user picked instead of an identifier. */
async function loadLocalFile(file: File): Promise<void> {
  const token = ++loadToken;
  const started = performance.now();
  hideGeneration();
  try {
    const text = await file.text();
    const format = detectFormat(file.name, text);
    if (format === null) {
      setStatus(`Could not read ${file.name}: expected a PDB, SDF or MOL file.`, true);
      return;
    }
    const name = structureTitle(text, file.name, format);
    const bytes = new TextEncoder().encode(text);
    if (format === "pdb") {
      if (state.viewer === null) {
        setStatus("The 3D viewer is not available, so a PDB file cannot be drawn.", true);
        return;
      }
      dom.exportButton.disabled = true;
      await showProtein({ id: name, name: `${slug(name)}.pdb`, bytes }, name, token, started, false);
    } else {
      await showLocalSdf(bytes, name, token);
    }
  } catch (error) {
    if (token !== loadToken) return;
    setStatus(`Could not open ${file.name}: ${describe(error)}`, true);
  } finally {
    if (token === loadToken) setBusy(false);
  }
}

/**
 * Show an SDF from memory.
 *
 * The same bytes feed the 3D stage and the 2D drawing, because a local record carries its
 * own coordinates. There is no PubChem metadata, so the markup has only what the title
 * line says.
 */
async function showLocalSdf(bytes: Uint8Array, name: string, token: number): Promise<void> {
  const viewer = state.viewer;
  const wasProtein = state.protein !== null;
  state.protein = null;
  state.compound = { name };
  state.compoundJson = JSON.stringify(state.compound);
  if (wasProtein) state.looks = JSON.parse(looksJson()) as Look[];
  if (wasProtein || state.look === null || !state.looks.some((look) => look.id === state.look?.id)) {
    state.look = state.looks[0] === undefined ? null : cloneLook(state.looks[0]);
  }

  if (viewer !== null) {
    setBusy(true, "Drawing…");
    await viewer.loadStructure(`${slug(name)}.sdf`, bytes);
    await viewer.setProteinOptions(null);
    if (token !== loadToken) return;
    if (state.look !== null) await viewer.applyLook(appliedLook() ?? state.look);
    if (token !== loadToken) return;
    await applyOrientation(viewer);
    if (token !== loadToken) return;
    dom.exportButton.disabled = false;
  }

  state.depictionSource = { name: `${slug(name)}.sdf`, bytes };
  state.depiction = null;
  dom.mode2d.disabled = false;
  renderLooks();
  syncAppearance();
  refreshOutput();
  if (state.mode === "2d") await showMode("2d");
  else applyMode();
  revealFigure();
  setStatus(`Loaded ${name} from file.`);
}

/** Hide the generate row, e.g. when a protein or a local file replaced the compound. */
function hideGeneration(): void {
  generationTarget = null;
  generating = false;
  dom.generateRow.hidden = true;
  dom.generateStatus.hidden = true;
}

/**
 * Offer a Colab generation after a load that fell back to 2D.
 *
 * The row stays hidden unless PubChem has no 3D record and no predicted structure is
 * cached, because that is the only case where a prediction changes the figure.
 */
function offerGeneration(key: string | undefined, compound: Compound): void {
  hideGeneration();
  if (key === undefined) return;
  const request: GenerationRequest = { key };
  if (compound.cid !== undefined) request.cid = compound.cid;
  if (compound.name !== undefined) request.name = compound.name;
  if (compound.smiles !== undefined) request.smiles = compound.smiles;
  generationTarget = { key, request };
  dom.generateRow.hidden = false;
  dom.generateButton.disabled = true;
  dom.generateNote.textContent =
    "PubChem has no 3D record for this compound, and this deployment has no structure service configured.";
  const target = generationTarget;
  void loadStructures().then((mod) => {
    if (generationTarget !== target || !mod.generationAvailable()) return;
    dom.generateButton.disabled = false;
    dom.generateNote.textContent =
      "PubChem has no 3D record for this compound. A prediction runs once on a Colab GPU and is cached.";
  }).catch(() => undefined);
}

/** Ask the service for a structure, wait for the file, then draw it. */
async function generateStructure(target: { key: string; request: GenerationRequest }): Promise<void> {
  generating = true;
  dom.generateButton.disabled = true;
  dom.generateStatus.hidden = false;
  dom.generateStatus.textContent = "Asking the structure service…";
  try {
    const structures = await loadStructures();
    const state = await structures.requestGeneration(target.request);
    if (state === "busy") {
      dom.generateStatus.textContent =
        "The generator is busy with another structure. There is no queue, so try again when it finishes.";
      return;
    }
    const bytes = await structures.waitForStructure(target.key, {
      onTick: (elapsed) => {
        dom.generateStatus.textContent = `Waiting for the Colab run (${Math.round(elapsed / 1000)} s)…`;
      },
    });
    if (bytes === null) {
      dom.generateStatus.textContent =
        "No structure arrived in time. The run may still finish and be cached; reload the compound later.";
      return;
    }
    dom.generateRow.hidden = true;
    await showGeneratedStructure(bytes, target.key);
  } catch (error) {
    dom.generateStatus.textContent =
      structuresModule !== null && error instanceof structuresModule.StructureServiceError
        ? error.message
        : `Generation failed: ${describe(error)}`;
  } finally {
    generating = false;
    dom.generateButton.disabled =
      generationTarget === null ||
      structuresModule === null ||
      !structuresModule.generationAvailable();
  }
}

/** Draw a structure the service generated, over the compound record already on the page. */
async function showGeneratedStructure(bytes: Uint8Array, key: string): Promise<void> {
  const viewer = state.viewer;
  if (viewer === null) {
    setStatus("The 3D viewer is not available, so the generated structure cannot be drawn.", true);
    return;
  }
  const token = loadToken;
  setBusy(true, "Drawing the generated structure…");
  try {
    await viewer.loadStructure(`generated-${key}.sdf`, bytes);
    await viewer.setProteinOptions(null);
    if (token !== loadToken) return;
    if (state.look !== null) await viewer.applyLook(appliedLook() ?? state.look);
    if (token !== loadToken) return;
    await applyOrientation(viewer);
    if (token !== loadToken) return;
    dom.exportButton.disabled = false;
    setStatus(
      `Loaded the generated structure (${viewer.count("all")} atoms). It stays cached for the next visit.`,
    );
  } finally {
    if (token === loadToken) setBusy(false);
  }
}
