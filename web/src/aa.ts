/**
 * How the live view antialiases.
 *
 * `supersample` is our patch on the old patinae build: draw the canvas at twice
 * its CSS size and let the browser downsample it. `smaa` is patinae's own SMAA 1x
 * at native resolution. `adaptive` keeps SMAA and raises the canvas to 2x once
 * the pointer is still, which is a supersampled frame exactly when one is looked at.
 *
 * Patinae has no MSAA in any mode, so every mode is a post-process or a bigger
 * canvas, never both multisampled.
 */

export type AntialiasMode = "supersample" | "smaa" | "adaptive";

const RAW = import.meta.env.VITE_AA as string | undefined;

/** The mode this build uses; adaptive is the default the vendored build supports. */
export const ANTIALIAS_MODE: AntialiasMode =
  RAW === "supersample" || RAW === "smaa" ? RAW : "adaptive";

/** Multiplier for the live canvas backing store at startup. */
export const CANVAS_SCALE = ANTIALIAS_MODE === "supersample" ? 2 : 1;

/** The multiplier a settled adaptive frame uses. */
export const SETTLED_SCALE = 2;

/** Whether this mode can raise the canvas scale at runtime. */
export function adaptive(): boolean {
  return ANTIALIAS_MODE === "adaptive";
}
