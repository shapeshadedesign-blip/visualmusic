import { describe, expect, it } from 'vitest';
import { YOU } from '../lenses/youScale';
import { familyLens, fillColours } from '../lenses/lens';
import { buildYouWeights } from '../you/weights';
import { aggregate, artist, graph } from './fixtures';
import { createYouLens } from './youLens';

describe('the "Your listening" lens', () => {
  const lens = createYouLens(buildYouWeights(aggregate([artist(2, 100), artist(3, 25)]), graph));
  const out = new Uint8Array(graph.count * 4);
  fillColours({ ...lens, prepare: () => (_i, c) => ((c[0] = 1), (c[1] = 0), (c[2] = 0)) }, graph, out);
  const code = (i: number): number => out[4 * i + 3] as number;

  it('marks played artists above neutral, and the heavier one higher', () => {
    expect(code(2)).toBeGreaterThan(YOU.neutral);
    expect(code(3)).toBeGreaterThan(YOU.neutral);
    expect(code(2)).toBeGreaterThan(code(3));
  });
  it('marks artists and genres with no plays as dimmed', () => {
    expect(code(4)).toBe(0);
    expect(code(5)).toBe(0);
  });
  it('scales genres against the largest genre, not against the largest artist', () => {
    // Rock holds both artists (125 plays) and punk holds Bo only (25): each kind has its own maximum.
    expect(code(0)).toBe(255);
    expect(code(1)).toBeGreaterThan(YOU.neutral);
    expect(code(1)).toBeLessThan(code(0));
    expect(code(2)).toBe(255);
  });
  it('keeps the family colours of the family lens', () => {
    expect(lens.prepare).toBe(familyLens.prepare);
    expect(lens.legend(graph)).toHaveLength(graph.manifest.families.length);
  });
});
