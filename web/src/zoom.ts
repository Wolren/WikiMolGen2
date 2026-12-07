/**
 * Wheel to zoom mapping for the 3D stage.
 *
 * A mouse wheel reports 100 CSS pixels per notch, a trackpad reports many small
 * deltas between notches. Scaling by the delta keeps the field of view moving
 * continuously instead of one fixed step per event.
 */

/** Chrome's wheel delta for one mouse notch, in CSS pixels. */
const WHEEL_NOTCH_PX = 100;

/** The most zoom one wheel event may ask for, so a fling cannot jump the view. */
export const MAX_WHEEL_NOTCHES = 3;

/**
 * Zoom notches for a wheel event: positive zooms in, negative zooms out.
 *
 * Scrolling up (`deltaY < 0`) zooms in, matching the zoom buttons.
 */
export function wheelNotches(deltaY: number): number {
  if (deltaY === 0 || !Number.isFinite(deltaY)) return 0;
  const notches = -deltaY / WHEEL_NOTCH_PX;
  return Math.max(-MAX_WHEEL_NOTCHES, Math.min(MAX_WHEEL_NOTCHES, notches));
}
