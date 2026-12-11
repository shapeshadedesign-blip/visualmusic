/**
 * When to draw. The map is static most of the time, so frames are drawn on demand instead of in a
 * free-running loop: nothing while the view is still, a capped rate while it moves, a slow steady
 * rate for the selection pulses, and nothing at all while the page is hidden. Pure functions so the
 * policy can be tested without a browser.
 */

/** Never faster than this, even on a 120 Hz display. */
export const MAX_FPS = 60;
/** Rate for pulses travelling along a selection while the camera is still. */
export const PULSE_FPS = 30;
/** After the last input or animation step the view counts as settled and gets one full-quality frame. */
export const SETTLE_MS = 180;
/** Frames may arrive this much early (vsync jitter) without being skipped. */
const EARLY_SLACK_MS = 2;

export interface FrameDemand {
  /** The page is hidden or minimised: draw nothing. */
  hidden: boolean;
  /** Something changed that has not been drawn yet. */
  dirty: boolean;
  /** Camera, cut-off or other input is changing the picture now. */
  active: boolean;
  /** Pulses are running (a selection is shown and motion is allowed). */
  pulsing: boolean;
}

/** Target gap between drawn frames in ms, or Infinity when no frame is wanted. */
export function frameInterval(d: FrameDemand): number {
  if (d.hidden) return Infinity;
  if (d.active || d.dirty) return 1000 / MAX_FPS;
  if (d.pulsing) return 1000 / PULSE_FPS;
  return Infinity;
}

/** Whether a frame arriving now, sinceLastMs after the previous drawn one, should be drawn. */
export function shouldDraw(d: FrameDemand, sinceLastMs: number): boolean {
  const gap = frameInterval(d);
  return Number.isFinite(gap) && sinceLastMs >= gap - EARLY_SLACK_MS;
}

/** How long to wait before asking for the next frame, or null when the loop can stop until woken. */
export function nextDelay(d: FrameDemand, sinceLastMs: number): number | null {
  const gap = frameInterval(d);
  if (!Number.isFinite(gap)) return null;
  return Math.max(0, gap - sinceLastMs - EARLY_SLACK_MS);
}

/** True while input or an animation changed the view within the settle window. */
export function isActive(nowMs: number, lastActivityMs: number): boolean {
  return nowMs - lastActivityMs < SETTLE_MS;
}
