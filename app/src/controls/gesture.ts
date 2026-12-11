export interface Pt {
  x: number;
  y: number;
}

export interface TwoFingerStep {
  /** Factor by which the fingers moved apart (above 1 zooms in). */
  zoom: number;
  /** Tilt change: both fingers moving up the screen together tilts towards the horizon. */
  dTilt: number;
  /** Turn: twisting the fingers clockwise turns the view clockwise. */
  dYaw: number;
}

/** Radians of tilt per pixel that both fingers travel together. */
export const TILT_PER_PIXEL = 0.006;

const TAU = Math.PI * 2;

/**
 * What two fingers did between two events: pinch (zoom), twist (turn) and drag up or down together (tilt). Each
 * is read on its own, so a pinch alone does not tilt (the fingers move in opposite directions) and a twist alone
 * does not zoom. Fingers are given in the same order before and after.
 */
export function twoFingerStep(before: readonly [Pt, Pt], after: readonly [Pt, Pt]): TwoFingerStep {
  const d0 = Math.hypot(before[0].x - before[1].x, before[0].y - before[1].y);
  const d1 = Math.hypot(after[0].x - after[1].x, after[0].y - after[1].y);
  const zoom = d0 > 1 && d1 > 1 ? d1 / d0 : 1;

  let dYaw = 0;
  if (d0 > 1 && d1 > 1) {
    const a0 = Math.atan2(before[1].y - before[0].y, before[1].x - before[0].x);
    const a1 = Math.atan2(after[1].y - after[0].y, after[1].x - after[0].x);
    dYaw = a1 - a0;
    // The angle wraps at the half turn: take the short way round.
    while (dYaw > Math.PI) dYaw -= TAU;
    while (dYaw < -Math.PI) dYaw += TAU;
  }

  const dy0 = after[0].y - before[0].y;
  const dy1 = after[1].y - before[1].y;
  const together = dy0 * dy1 > 0 ? Math.sign(dy0) * Math.min(Math.abs(dy0), Math.abs(dy1)) : 0;
  return { zoom, dTilt: -together * TILT_PER_PIXEL, dYaw };
}

/**
 * What a one-pointer drag does. A plain drag does the view's own action (`dragMode`: pan the globe, orbit the flat
 * map) and a right-, middle- or modifier-drag does the other.
 */
export function dragAction(plain: boolean, dragMode: 'pan' | 'orbit'): 'pan' | 'orbit' {
  const other = dragMode === 'orbit' ? 'pan' : 'orbit';
  return plain ? dragMode : other;
}
