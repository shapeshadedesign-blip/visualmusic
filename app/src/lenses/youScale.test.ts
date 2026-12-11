import { describe, expect, it } from 'vitest';
import { YOU, brightnessFactor, decodeEmphasis, edgeFactor, emphasisByte, listenedAmount, radiusFactor, youStrength } from './youScale';

describe('weight to strength', () => {
  it('scales by square root against the largest weight of the kind', () => {
    expect(youStrength(100, 100)).toBe(1);
    expect(youStrength(25, 100)).toBeCloseTo(0.5, 10);
    expect(youStrength(1, 10000)).toBeCloseTo(0.01, 10);
  });
  it('gives no strength to no listening, a missing maximum or a negative weight', () => {
    expect(youStrength(0, 100)).toBe(0);
    expect(youStrength(5, 0)).toBe(0);
    expect(youStrength(-3, 100)).toBe(0);
    expect(youStrength(Number.NaN, 100)).toBe(0);
  });
  it('never passes 1, even when a weight is above the stated maximum', () => {
    expect(youStrength(400, 100)).toBe(1);
  });
});

describe('emphasis code', () => {
  it('is 0 for a node with no listening and above the neutral value for every listened one', () => {
    expect(emphasisByte(0, 100)).toBe(0);
    for (const w of [1, 2, 50, 100]) expect(emphasisByte(w, 100)).toBeGreaterThan(YOU.neutral);
  });
  it('fits one byte and rises with the weight', () => {
    let last: number = YOU.neutral;
    for (const w of [1, 4, 16, 64, 256, 1024, 4096]) {
      const code = emphasisByte(w, 4096);
      expect(code).toBeGreaterThanOrEqual(last);
      expect(code).toBeLessThanOrEqual(255);
      last = code;
    }
    expect(emphasisByte(4096, 4096)).toBe(255);
  });
  it('round trips to a boost between the floor and 1 for listened nodes', () => {
    const one = decodeEmphasis(emphasisByte(1, 100000));
    expect(one.boost).toBeGreaterThanOrEqual(YOU.floor - 0.01);
    expect(one.boost).toBeLessThan(0.4);
    expect(one.dim).toBe(0);
    expect(decodeEmphasis(255).boost).toBe(1);
  });
  it('decodes 0 as fully dimmed and the neutral value as no effect', () => {
    expect(decodeEmphasis(0)).toEqual({ boost: 0, dim: 1 });
    expect(decodeEmphasis(YOU.neutral)).toEqual({ boost: 0, dim: 0 });
  });
  it('blends linearly across a lens cross-fade: halfway from neutral to unlistened is half dimmed', () => {
    const mid = (YOU.neutral + 0) / 2;
    expect(decodeEmphasis(mid).dim).toBeCloseTo(0.5, 2);
  });
});

describe('brightness and size', () => {
  it('leaves a node untouched under another lens', () => {
    const n = decodeEmphasis(YOU.neutral);
    expect(brightnessFactor(n.boost, n.dim)).toBe(1);
    expect(radiusFactor(n.boost)).toBe(1);
  });
  it('dims an unlistened node strongly but not to nothing', () => {
    const d = decodeEmphasis(0);
    const f = brightnessFactor(d.boost, d.dim);
    expect(f).toBeGreaterThan(0.1);
    expect(f).toBeLessThan(0.4);
  });
  it('brightens and enlarges a listened node more the more it was played', () => {
    const weak = decodeEmphasis(emphasisByte(4, 10000));
    const strong = decodeEmphasis(emphasisByte(9000, 10000));
    expect(brightnessFactor(weak.boost, weak.dim)).toBeGreaterThan(1);
    expect(brightnessFactor(strong.boost, strong.dim)).toBeGreaterThan(brightnessFactor(weak.boost, weak.dim));
    expect(radiusFactor(strong.boost)).toBeGreaterThan(radiusFactor(weak.boost));
  });
  it('grows the boost with the square root of the plays, not linearly', () => {
    const b = (w: number) => decodeEmphasis(emphasisByte(w, 10000)).boost - YOU.floor;
    expect(b(2500) / b(10000)).toBeCloseTo(0.5, 1);
  });
});

describe('listened amount and edges', () => {
  it('counts any listened node as fully listened, and a neutral one as not at all', () => {
    expect(listenedAmount(decodeEmphasis(emphasisByte(1, 100000)).boost)).toBe(1);
    expect(listenedAmount(0)).toBe(0);
  });
  it('keeps an edge normal when either end is listened and fades one with no listened end', () => {
    expect(edgeFactor(0, 1)).toBe(1);
    expect(edgeFactor(1, 0)).toBe(1);
    expect(edgeFactor(1, 1)).toBe(YOU.edgeDim);
    expect(edgeFactor(0, 0)).toBe(1);
  });
});
