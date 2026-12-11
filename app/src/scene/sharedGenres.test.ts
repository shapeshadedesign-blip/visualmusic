import { describe, expect, it } from 'vitest';
import { rankSharedGenres, SharedGenreCache } from './sharedGenres';

const adjacency: Record<number, number[]> = { 1: [10, 11, 11, 12, 2], 2: [11, 12, 13], 3: [12] };
const near = (n: number): number[] => adjacency[n] ?? [];

describe('rankSharedGenres', () => {
  it('puts genres linked to more selected nodes first, then by index, and counts each node once', () => {
    const r = rankSharedGenres([1, 2, 3], near, () => true);
    // 12 is linked to all three; 11 to two (1 twice, counted once); 10 and 13 to one each. Node 2 is a member.
    expect(r.order).toEqual([12, 11, 10, 13]);
    expect(r.links.get(11)).toBe(2);
    expect(r.links.get(12)).toBe(3);
    expect(r.links.has(2)).toBe(false);
  });

  it('leaves out what keep refuses', () => {
    expect(rankSharedGenres([1, 2], near, (i) => i !== 11).order).toEqual([12, 10, 13]);
  });

  it('is empty for no selection', () => {
    expect(rankSharedGenres([], near, () => true)).toEqual({ order: [], links: new Map() });
  });
});

describe('SharedGenreCache', () => {
  const run = (cache: SharedGenreCache, sel: readonly number[], cut = 1, island = true) => cache.get(sel, cut, island, () => rankSharedGenres(sel, near, () => true));

  it('works the ranking out once while nothing it depends on changes', () => {
    const cache = new SharedGenreCache();
    const sel = [1, 2];
    const first = run(cache, sel);
    expect(run(cache, sel)).toBe(first);
    expect(run(cache, sel)).toBe(first);
    expect(cache.computed).toBe(1);
  });

  it('works it out again for a new selection array, a new cut-off or the island switch', () => {
    const cache = new SharedGenreCache();
    const sel = [1, 2];
    run(cache, sel);
    run(cache, [1, 2]);
    expect(cache.computed).toBe(2);
    run(cache, [1, 2], 0.5);
    expect(cache.computed).toBe(3);
    run(cache, [1, 2], 0.5, false);
    expect(cache.computed).toBe(4);
  });
});
