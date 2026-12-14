/**
 * Full screen for the figure.
 *
 * The stage is the element that goes full screen, so the toolbar stays on top of the
 * canvas and the download is still in reach. Inside browser full screen (F11) the stage
 * overlays instead, so leaving it keeps the browser chrome hidden. The button is hidden
 * where the API is not available, which is the case inside an iframe without
 * `allowfullscreen`.
 */

import { dom } from "./context.js";

/** The box that goes full screen: the figure card, not the page. */
function stageElement(): HTMLElement | null {
  const stage = dom.viewerHost.closest(".stage");
  return stage instanceof HTMLElement ? stage : null;
}

/** Overlay form state, used inside browser full screen. */
let overlayActive = false;

/** Whether the window itself already fills the screen, as under F11. */
function inWindowFullscreen(): boolean {
  const legacy = (window as { fullScreen?: boolean }).fullScreen;
  if (legacy !== undefined) return legacy;
  return window.innerWidth === window.screen.width && window.innerHeight === window.screen.height;
}

function syncButton(): void {
  const active = document.fullscreenElement !== null || overlayActive;
  dom.fullscreen.textContent = active ? "Exit full screen" : "Full screen";
  dom.fullscreen.setAttribute("aria-pressed", String(active));
}

/** Toggle the CSS overlay form of molecule full screen. */
function setOverlay(stage: HTMLElement, on: boolean): void {
  overlayActive = on;
  stage.classList.toggle("is-overlay-fullscreen", on);
  syncButton();
}

/** Wire the full-screen button once, after the document exists. */
export function bindFullscreen(): void {
  const stage = stageElement();
  if (stage === null) return;
  // Without the API or iframe permission the button hides.
  if (!document.fullscreenEnabled) {
    dom.fullscreen.hidden = true;
    return;
  }

  dom.fullscreen.hidden = false;
  dom.fullscreen.addEventListener("click", () => {
    if (overlayActive) {
      setOverlay(stage, false);
      return;
    }
    if (document.fullscreenElement !== null) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    // Element full screen would swallow the F11 state on exit, so overlay instead.
    if (inWindowFullscreen()) {
      setOverlay(stage, true);
      return;
    }
    void stage.requestFullscreen().catch(() => {
      // A refused request leaves the layout alone; the toolbar button stays as it is.
    });
  });
  document.addEventListener("keydown", (event) => {
    if (overlayActive && event.key === "Escape") setOverlay(stage, false);
  });
  document.addEventListener("fullscreenchange", syncButton);
  syncButton();
}
