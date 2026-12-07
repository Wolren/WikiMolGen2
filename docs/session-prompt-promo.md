# Next session: a smooth real-time promo for WikiMolGen 2

Paste this whole file into a fresh session. It is self-contained.

---

## Mission

Replace the current frame-by-frame promo with a real-time, 60 fps recording of the app, and make the 4CR2 zoom continuous in the app itself. Keep the current structure: dark theme throughout, the page first, doxorubicin, 4CR2, and the settings tour last. 30 seconds.

## Current state

- App: `D:\Projects\web\wikimolgen2`, branch `patinae-rewrite`, HEAD `d7118d6`, clean.
- Promo: `docs/promo.mp4` and `docs/promo.gif`, 29.4 s, 1280x720, dark theme, settings last.
- Capture scripts live in `D:\Scratch\dsh`: `capture-ui-dark.mjs`, `capture-4cr2-long.mjs`, `capture-promo-fs.mjs`. They drive the page over CDP in an offscreen Chrome window and save PNG frames.
- The 4CR2 dive uses 120 real frames, no interpolation. The rest still comes from discrete frame capture at 15 fps.

## Problems to fix

1. Motion is captured frame by frame, so rotation and pan are choppy compared with a real-time recording.
2. The 4CR2 zoom steps visibly. The cause is the app, not the recorder: `web/src/view.ts` maps every wheel event to one fixed FOV notch (`zoomScene(event.deltaY < 0 ? 1 : -1)`), and `Renderer.zoomBy` multiplies the FOV by 0.88. A better recorder cannot remove these steps.

## Workstreams

### A. Continuous zoom in the app

- In `web/src/view.ts`, keep the wheel handler but scale it by the wheel delta instead of the sign, e.g. notches = `clamp(event.deltaY / 100, -3, 3)` or FOV *= `pow(0.88, deltaY / 100)`.
- Keep `MIN_FOV_DEG` and `MAX_FOV_DEG` clamps and the existing zoom buttons working.
- Add a unit test for the notch mapping and update the stage note if the wording changes.
- Acceptance: a 20-notch dive produces many small FOV changes, not 20 jumps.

### B. Real-time capture

- Launch Chrome in a visible window at a known position and size, with the app at 1280x720 or larger.
- Record that window at 60 fps with ffmpeg `gdigrab` (or OBS if available).
- Drive the gestures with CDP pointer events paced in real time: one continuous left drag for rotation, middle drag for pan, wheel events for zoom.
- Capture the UI tour, doxorubicin and 4CR2 in the same dark theme. Use `--disable-background-timer-throttling` style flags only if they do not change the visuals.
- Acceptance: the recorded clip has 60 fps motion with no duplicated-frame stutter.

### C. Assembly

- Cut the best passages, order them: intro, doxorubicin, 4CR2, settings last.
- Use fade-through-black joins only. No interpolation, no warping, real frames only.
- Target 30 s, dark theme throughout, 1280x720.
- Write `docs/promo.mp4` and a 512 px GIF under 5 MB, update the README alt text, commit, push and publish.

## Rules

- Dark theme throughout. Settings last. No exceptions.
- Never use motion interpolation for the figure. More real frames or a slower gesture only.
- Commit locally and push when done. Imperative subjects under 72 characters.
- Verify before claiming: `ffprobe` the duration and size, inspect frames at each scene boundary, and check that no segment is a freeze or a warp.

## Verification commands

```
ffprobe -v error -show_entries format=duration -of csv=p=0 docs/promo.mp4
ffmpeg -ss <t> -i docs/promo.mp4 -frames:v 1 D:\Scratch\dsh\check.png
cd web; npm test; npm run build
```
