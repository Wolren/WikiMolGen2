# Vendored: patinae web viewer 0.5.4

These files are a **build output**, copied here verbatim from the build described below.
Nothing in this directory is edited by hand, to change it, rebuild from source and copy
again.

The build carries **one local patch**: a runtime canvas scale for adaptive supersampling.
Everything else is upstream as built. See [Local patch](#local-patch-runtime-canvas-scale)
below.

| | |
| --- | --- |
| Upstream | <https://github.com/zmactep/patinae> (formerly PyMOL-RS) |
| Commit | `e5359c04ab5f7f1f1cf41f7ce0814674639605e4` |
| Version | 0.5.4 (`web/package.json`) |
| Licence | BSD-3-Clause, see `LICENSE` in this directory |
| Built | 2026-12-10 |

## Antialiasing

The web build has **no MSAA**: every pipeline is `sample_count: 1`. Upstream now ships
**SMAA 1x** as the raster antialiaser (`set raster_antialias, smaa`; `antialias` is a
deprecated alias for the ray antialiaser and `fxaa_enabled` for the raster one). SMAA is a
post-process at native resolution, so it costs two full-screen passes rather than extra
raster work. It applies to the live viewport and to the PNG export, including alpha-only
edges in transparent exports.

The local supersampling patch below is not a substitute for it: SMAA reconstructs edges it
can detect, supersampling averages real samples. WikiMolGen 2 runs both, see
[Local patch](#local-patch-runtime-canvas-scale).

## Local patch: runtime canvas scale

**What.** A `renderScale` field multiplied into the backing store in `syncCanvasSize`
(`web/ts/src/core/viewer.ts`), and `ViewerCore.setRenderScale(scale)` to change it at
runtime, forwarded by `PatinaeViewer.setRenderScale` (`api.ts`). The scale is clamped to
1..4.

**Why.** SMAA covers edges, but a frame that is read, not dragged, also benefits from real
samples. `web/src/renderer.ts` drops the canvas to 1x while the pointer moves and raises it
to 2x 250 ms after it stops: an interaction frame pays for SMAA only, and a settled frame
has SMAA plus the supersampled canvas. The earlier build carried a constructor-only
`renderScale`, which could not adapt.

**What is deliberately not touched.** Pointer input. `devicePixelRatio` stays the value the
wasm sees through `configure_interaction` and every `offsetX * dpr` conversion, so panning
and rotation keep working. An earlier attempt scaled the input ratio too and killed camera
input entirely, which is why `syncCanvasSize` is the only place the factor is applied.

**Cost.** 4x the pixels in the live viewport while settled (574x825 CSS -> 1148x1651
backing in the app), 1x while interacting. Measured on this workstation with a 576-atom
structure, all three modes held 60 fps, so the cost only matters on weaker hardware or a
larger canvas.

## Why vendored instead of a dependency

patinae's `web/` crate declares its own `[workspace]` and depends on the rest of patinae
by **path** (`../crates/patinae-render`, …). That means:

* it cannot be consumed as a `cargo` git dependency, cargo resolves a git dependency
  through the manifest at the repository root, and this package is not a member of that
  workspace;
* depending on it by path would tie this repo to a checkout outside it;
* publishing it would mean copying ~200k lines into this repository.

So the page consumes the built ES module and its wasm directly. The cost is that
upgrading means re-running the build below, which is why the commit is recorded here.

## Rebuild

Requires a Rust toolchain with `wasm32-unknown-unknown`, and Node 22+.

```powershell
git clone https://github.com/zmactep/patinae.git <scratch>\patinae
git -C <scratch>\patinae checkout e5359c04ab5f7f1f1cf41f7ce0814674639605e4
rustup target add wasm32-unknown-unknown
cd <scratch>\patinae\web
npm install
npm run build          # wasm-pack + vite, writes dist/ and pkg/
```

Re-apply the local patch in `web/ts/src/core/viewer.ts` and `api.ts` before the last step if
the runtime scale is wanted. Then copy the three files below from `web/dist/` into this
directory, plus the repository `LICENSE`:

```
patinae-viewer.js       # the ES module facade (PatinaeViewer)
patinae_web_bg.wasm     # the renderer (WebGPU only)
patinae_web-<hash>.js   # wasm-bindgen glue; the hash changes between builds
```

`patinae-viewer.js` resolves `patinae_web_bg.wasm` relative to its own URL, so all three
files must stay together under the same path. The facade also imports its glue chunk by
relative path, keep it alongside.

## What the vendored build does not include

* No native plugins (`plugins/raytracer` is a native cdylib), so no ray tracing here.
* No MSAA, and the offscreen render multiplier is unused; upstream closed that as out of
  scope (patinae issue 36).
* `wasm-pack build --no-opt` is what `npm run build` runs, so the wasm is **not**
  wasm-opt'd. A production deploy would add that pass for a smaller payload.
