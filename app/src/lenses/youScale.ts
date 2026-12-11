/**
 * The "Your listening" lens, scalar part: how a play count becomes brightness and size, and how that travels to
 * the shaders. It lives in the main chunk because the shaders read its constants; the lens itself (built from the
 * visitor's data) is in the lazily loaded part.
 *
 * Transport: the alpha byte of the per-node colour textures holds an emphasis code. 128 means "this lens does not
 * emphasise the node" (every other lens writes it), values above it are listened nodes (strength 1..127), values
 * below it dim the node (0 = fully dimmed). A linear blend between two codes, which is what the lens cross-fade does,
 * therefore fades the effect in and out without any extra uniform.
 */

export const YOU = {
  neutral: 128,
  /** Code steps above neutral. */
  boostSteps: 127,
  /** A listened node starts at this share of the full boost, so a single play is still seen at overview zoom. */
  floor: 0.3,
  /** Brightness: alpha *= 1 + gain * boost. */
  gain: 1.4,
  /** Radius: r *= 1 + sizeGain * boost. */
  sizeGain: 0.9,
  /** Unlistened nodes keep this share of their brightness. */
  dim: 0.28,
  /** An edge with no listened end keeps this share of its brightness. */
  edgeDim: 0.35,
  /** boost * ramp, clamped to 1, is how fully a node counts as listened (it then ignores level of detail and dust). */
  listenedRamp: 4,
  /** Base opacity of a listened artist (an unlistened artist is faint dust at 0.12). */
  artistBase: 0.36,
  /** Smallest on-screen radius of a listened node, in css pixels: minPx + minPxGain * boost. */
  minPx: 1.7,
  minPxGain: 2.3,
} as const;

const clamp01 = (v: number): number => Math.min(Math.max(v, 0), 1);

/** Square-root scaling of a weight against the largest weight of its kind: 0 for no listening, 1 for the top one. */
export function youStrength(weight: number, max: number): number {
  if (!(weight > 0) || !(max > 0)) return 0;
  return Math.sqrt(Math.min(weight, max) / max);
}

/** Emphasis code for the colour texture's alpha byte: 0 for a node with no listening, 129..255 for a listened one. */
export function emphasisByte(weight: number, max: number): number {
  const s = youStrength(weight, max);
  if (s === 0) return 0;
  const boost = YOU.floor + (1 - YOU.floor) * s;
  return YOU.neutral + Math.max(1, Math.round(boost * YOU.boostSteps));
}

/** What a shader makes of a code (it does the same arithmetic): boost 0..1 for listened nodes, dim 0..1 for the others. */
export function decodeEmphasis(code: number): { boost: number; dim: number } {
  return { boost: clamp01((code - YOU.neutral) / YOU.boostSteps), dim: clamp01((YOU.neutral - code) / YOU.neutral) };
}

/** How fully a node counts as listened (1 from the weakest listened node up); level of detail cannot hide it. */
export function listenedAmount(boost: number): number {
  return clamp01(boost * YOU.listenedRamp);
}

/** Brightness multiplier on a node's opacity. */
export function brightnessFactor(boost: number, dim: number): number {
  return (1 + YOU.gain * boost) * (1 - dim * (1 - YOU.dim));
}

/** Radius multiplier. */
export function radiusFactor(boost: number): number {
  return 1 + YOU.sizeGain * boost;
}

/** Opacity multiplier of an edge from the dim values of its two ends: normal when either end is listened. */
export function edgeFactor(dimA: number, dimB: number): number {
  return 1 - Math.min(dimA, dimB) * (1 - YOU.edgeDim);
}
