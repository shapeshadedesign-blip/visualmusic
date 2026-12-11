import { describe, expect, it } from 'vitest';
import { FAST_STREAK, initialGovernor, MOVING_STEP, pixelRatioFor, postSettings, renderScale, SCALE_STEPS, SLOW_STREAK, stepGovernor, type GovernorInput, type GovernorState } from './governor';

const BUDGET = 1000 / 60;
const input = (over: Partial<GovernorInput>): GovernorInput => ({ quality: 'auto', moving: true, frameMs: BUDGET, budgetMs: BUDGET, ...over });
const repeat = (s: GovernorState, n: number, i: GovernorInput): GovernorState => {
  for (let k = 0; k < n; k++) s = stepGovernor(s, i);
  return s;
};

describe('pixel ratio', () => {
  it('caps Auto at 1.5 on a Retina screen and keeps lower ratios as they are', () => {
    expect(pixelRatioFor('auto', 2)).toBe(1.5);
    expect(pixelRatioFor('auto', 1)).toBe(1);
  });
  it('lets High go to 2 but not beyond, and holds Low at 1', () => {
    expect(pixelRatioFor('high', 3)).toBe(2);
    expect(pixelRatioFor('low', 2)).toBe(1);
  });
  it('falls back to 1 for a missing ratio', () => {
    expect(pixelRatioFor('auto', 0)).toBe(1);
  });
});

describe('render scale', () => {
  it('is full resolution at rest in every mode', () => {
    for (const q of ['auto', 'high', 'low'] as const) expect(renderScale(q, false, initialGovernor())).toBe(1);
  });
  it('drops to the moving step in Auto only while the camera moves', () => {
    expect(renderScale('auto', true, initialGovernor())).toBe(SCALE_STEPS[MOVING_STEP]);
    expect(renderScale('high', true, initialGovernor())).toBe(1);
    expect(renderScale('low', true, initialGovernor())).toBe(1);
  });
  it('goes lower after a run of frames over budget, and not before', () => {
    const slow = input({ frameMs: BUDGET * 2 });
    const early = repeat(initialGovernor(), SLOW_STREAK - 1, slow);
    expect(renderScale('auto', true, early)).toBe(SCALE_STEPS[MOVING_STEP]);
    const later = stepGovernor(early, slow);
    expect(renderScale('auto', true, later)).toBeLessThan(SCALE_STEPS[MOVING_STEP] as number);
  });
  it('never goes below the lowest step', () => {
    const s = repeat(initialGovernor(), SLOW_STREAK * 20, input({ frameMs: BUDGET * 3 }));
    expect(renderScale('auto', true, s)).toBe(SCALE_STEPS[SCALE_STEPS.length - 1]);
  });
  it('recovers one step only after a long run of fast frames', () => {
    const down = repeat(initialGovernor(), SLOW_STREAK, input({ frameMs: BUDGET * 2 }));
    expect(down.extra).toBe(1);
    const brief = repeat(down, FAST_STREAK - 1, input({ frameMs: BUDGET * 0.3 }));
    expect(brief.extra).toBe(1);
    expect(stepGovernor(brief, input({ frameMs: BUDGET * 0.3 })).extra).toBe(0);
  });
  it('does not count one slow frame among normal ones', () => {
    let s = initialGovernor();
    for (let k = 0; k < 40; k++) s = stepGovernor(s, input({ frameMs: k % 3 === 0 ? BUDGET * 2 : BUDGET }));
    expect(s.extra).toBe(0);
  });
  it('ignores frame times when High or Low is chosen', () => {
    const s = repeat(initialGovernor(), 30, input({ quality: 'high', frameMs: BUDGET * 5 }));
    expect(s.extra).toBe(0);
  });
});

describe('post processing cost', () => {
  it('skips bloom when the user turns it off', () => {
    expect(postSettings('auto', 1, false).bloomLevel).toBe(0);
  });
  it('uses the cheaper quarter resolution bloom when Auto is rendering small, and in Low', () => {
    expect(postSettings('auto', 1, true).bloomLevel).toBe(2);
    expect(postSettings('auto', 0.5, true).bloomLevel).toBe(1);
    expect(postSettings('low', 1, true)).toEqual({ bloomLevel: 1, samples: 0 });
  });
  it('multisamples 2x in Auto, 4x in High and not at all in Low', () => {
    expect(postSettings('auto', 1, true).samples).toBe(2);
    expect(postSettings('high', 1, true).samples).toBe(4);
    expect(postSettings('low', 1, true).samples).toBe(0);
  });
  it('keeps multisampling and full bloom in High', () => {
    expect(postSettings('high', 0.5, true)).toEqual({ bloomLevel: 2, samples: 4 });
  });
});
