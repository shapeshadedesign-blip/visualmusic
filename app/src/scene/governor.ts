/**
 * Render resolution. The canvas is drawn at a device pixel ratio capped below the screen's (a Retina
 * laptop at ratio 2 pushes four times the pixels of ratio 1 for little visible gain on glowing points),
 * and in Auto the share of that resolution actually drawn drops while the camera moves or when frames
 * run over budget, then returns to full when the view settles. Pure functions, no browser needed.
 */

export type Quality = 'auto' | 'high' | 'low';
export const QUALITIES: Quality[] = ['auto', 'high', 'low'];

/** Render scale steps, highest first. Index 0 is full resolution. */
export const SCALE_STEPS = [1, 0.8, 0.65, 0.5] as const;
/** While the camera moves in Auto, start at this step (0.8): soft for a moment, sharp again at rest. */
export const MOVING_STEP = 1;
const SLOW_FACTOR = 1.2;
const FAST_FACTOR = 0.8;
/** Consecutive slow frames before dropping a step, and fast frames before regaining one. */
export const SLOW_STREAK = 4;
export const FAST_STREAK = 45;

export interface GovernorState {
  /** Extra steps down from the moving baseline, caused by frames over budget. */
  extra: number;
  slow: number;
  fast: number;
}

export const initialGovernor = (): GovernorState => ({ extra: 0, slow: 0, fast: 0 });

/** Device pixel ratio the canvas is allocated at. */
export function pixelRatioFor(quality: Quality, deviceRatio: number): number {
  const dpr = deviceRatio > 0 ? deviceRatio : 1;
  if (quality === 'high') return Math.min(dpr, 2);
  if (quality === 'low') return 1;
  return Math.min(dpr, 1.5);
}

export interface GovernorInput {
  quality: Quality;
  /** The camera or cut-off is changing the picture. */
  moving: boolean;
  /** Gap since the previous drawn frame while frames are running back to back, in ms. */
  frameMs: number;
  budgetMs: number;
}

/** Updates the over-budget tracking from one more measured frame. Only Auto adapts. */
export function stepGovernor(s: GovernorState, input: GovernorInput): GovernorState {
  if (input.quality !== 'auto' || !input.moving) return s.slow === 0 && s.fast === 0 ? s : { ...s, slow: 0, fast: 0 };
  const maxExtra = SCALE_STEPS.length - 1 - MOVING_STEP;
  if (input.frameMs > input.budgetMs * SLOW_FACTOR) {
    const slow = s.slow + 1;
    if (slow >= SLOW_STREAK && s.extra < maxExtra) return { extra: s.extra + 1, slow: 0, fast: 0 };
    return { ...s, slow, fast: 0 };
  }
  if (input.frameMs < input.budgetMs * FAST_FACTOR) {
    const fast = s.fast + 1;
    if (fast >= FAST_STREAK && s.extra > 0) return { extra: s.extra - 1, slow: 0, fast: 0 };
    return { ...s, slow: 0, fast };
  }
  return { ...s, slow: 0, fast: 0 };
}

/** Share of the allocated resolution to draw this frame. */
export function renderScale(quality: Quality, moving: boolean, s: GovernorState): number {
  if (quality !== 'auto' || !moving) return 1;
  const step = Math.min(MOVING_STEP + s.extra, SCALE_STEPS.length - 1);
  return SCALE_STEPS[step] as number;
}

export interface PostSettings {
  /** 2: half and quarter resolution blur, 1: quarter resolution only, 0: no bloom. */
  bloomLevel: 0 | 1 | 2;
  /** Multisampling of the scene target. */
  samples: 0 | 2 | 4;
}

/**
 * Bloom and antialiasing cost for the current quality, the scale in use and whether the user has bloom on.
 * Multisampling is the largest single cost of the scene target (measured on an M4 Pro: 4x about 4.6 ms a frame,
 * 2x 3.3 ms, none 2.9 ms at ratio 1.5), so Auto takes 2x and only High pays for 4x.
 */
export function postSettings(quality: Quality, scale: number, bloomOn: boolean): PostSettings {
  const samples = quality === 'low' ? 0 : quality === 'high' ? 4 : 2;
  if (!bloomOn) return { bloomLevel: 0, samples };
  if (quality === 'low') return { bloomLevel: 1, samples };
  if (quality === 'high') return { bloomLevel: 2, samples };
  return { bloomLevel: scale < 0.7 ? 1 : 2, samples };
}
