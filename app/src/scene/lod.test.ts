import { describe, expect, it } from 'vitest';
import { listenedAmount } from '../lenses/youScale';
import { labelBudget, lodFor, rankFade, rankWithListening } from './lod';

describe('level of detail by zoom', () => {
  it('shows more genres and artists as the camera comes closer', () => {
    const far = lodFor(1, 33000);
    const near = lodFor(8, 33000);
    expect(near.genreShare).toBeGreaterThan(far.genreShare);
    expect(near.artistShare).toBeGreaterThan(far.artistShare);
    expect(near.genreShare).toBe(1);
  });
  it('keeps artists to a small share at the framed view and shows nearly all when close', () => {
    expect(lodFor(1, 33000).artistShare).toBeLessThan(0.3);
    expect(lodFor(10, 33000).artistShare).toBeGreaterThan(0.95);
  });
  it('thins a very large map more than the real one at the same zoom', () => {
    const real = lodFor(1, 33000);
    const stress = lodFor(1, 100000);
    expect(stress.genreShare).toBeLessThan(real.genreShare);
    expect(stress.artistShare).toBeLessThan(real.artistShare);
    expect(stress.minEdgePx).toBeGreaterThan(real.minEdgePx);
  });
  it('stays within 0 to 1 for extreme inputs', () => {
    for (const z of [0, 0.001, 1, 1e6]) for (const n of [0, 1, 500000]) {
      const l = lodFor(z, n);
      expect(l.genreShare).toBeGreaterThanOrEqual(0);
      expect(l.genreShare).toBeLessThanOrEqual(1);
      expect(l.artistShare).toBeGreaterThanOrEqual(0);
      expect(l.artistShare).toBeLessThanOrEqual(1);
    }
  });
  it('allows more labels when zoomed in, up to a ceiling', () => {
    expect(labelBudget(4)).toBeGreaterThan(labelBudget(1));
    expect(labelBudget(1000)).toBeLessThanOrEqual(60);
  });
  it('fades a node out just beyond the cut-off rank and keeps the notable ones whole', () => {
    expect(rankFade(0.1, 0.5)).toBe(1);
    expect(rankFade(0.6, 0.5)).toBe(0);
    expect(rankFade(0.5, 0.5)).toBeGreaterThan(0);
    expect(rankFade(0.5, 0.5)).toBeLessThan(1);
  });
});

describe('level of detail with the listening lens on', () => {
  it('keeps a listened node fully visible past the rank cut-off, at overview zoom', () => {
    const lod = lodFor(1, 33000);
    const farRank = rankFade(0.97, lod.artistShare);
    expect(farRank).toBe(0);
    expect(rankWithListening(farRank, listenedAmount(0.3))).toBe(1);
  });
  it('leaves a node that is not listened to the ordinary cut-off', () => {
    expect(rankWithListening(0, 0)).toBe(0);
    expect(rankWithListening(0.6, 0)).toBe(0.6);
  });
});
