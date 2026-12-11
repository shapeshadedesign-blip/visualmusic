import { describe, expect, it } from 'vitest';
import { createYouStorage, DB_NAME } from './storage';
import { fakeIndexedDB } from './testkit';
import type { YouAggregate } from './types';

const aggregate = (bundleKey: string): YouAggregate => ({
  format: 'music-visual-you',
  version: 1,
  bundleKey,
  artists: [{ node: 3, plays: 10, minutes: 40.5, firstMs: 1, lastMs: 2, years: { 2020: 10 } }],
  summary: {
    sources: ['paste'], files: 1, filesSkipped: 0, plays: 11, playsMatched: 10, playsUnmatched: 1,
    ignored: { podcasts: 0, variousArtists: 0, emptyNames: 0, tooShort: 0, duplicates: 0, unreadable: 0 },
    artistsMatched: 1, artistsUnmatched: 1, artistsUnmatchedCapped: false, ambiguousArtists: 0, ambiguousPlays: 0, playsViaAlias: 0, artistsViaAlias: 0,
    range: { firstMs: 1, lastMs: 2 }, topUnmatched: [{ name: 'Someone', plays: 1 }], warnings: [],
  },
});

describe('IndexedDB storage of the totals', () => {
  it('returns what was saved when the bundle key matches, minus the in-memory unmatched list', async () => {
    const idb = fakeIndexedDB();
    const s = createYouStorage(() => idb);
    expect(await s.save(aggregate('key-A'))).toBe(true);
    const r = await s.load('key-A');
    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      expect(r.aggregate.artists).toEqual(aggregate('key-A').artists);
      expect(r.aggregate.summary.topUnmatched).toEqual([]);
      expect(r.aggregate.summary.playsMatched).toBe(10);
    }
  });

  it('says there is nothing when nothing was saved', async () => {
    expect(await createYouStorage(() => fakeIndexedDB()).load('key-A')).toEqual({ status: 'none' });
  });

  it('does not create a database just by looking: nothing is written unless the visitor opts in', async () => {
    const idb = fakeIndexedDB();
    expect(await createYouStorage(() => idb).load('key-A')).toEqual({ status: 'none' });
    expect(idb.has(DB_NAME)).toBe(false);
  });

  it('treats totals saved for another bundle as stale and deletes them', async () => {
    const idb = fakeIndexedDB();
    const s = createYouStorage(() => idb);
    await s.save(aggregate('key-A'));
    expect(await s.load('key-B')).toEqual({ status: 'stale' });
    expect(idb.has(DB_NAME)).toBe(false);
    expect(await s.load('key-A')).toEqual({ status: 'none' });
  });

  it('treats an unreadable stored value as stale', async () => {
    const idb = fakeIndexedDB();
    const s = createYouStorage(() => idb);
    await s.save(aggregate('key-A'));
    const stored = idb.peek(DB_NAME, 'totals', 'current') as { aggregate: { artists: unknown } };
    stored.aggregate.artists = 'garbage';
    expect(await s.load('key-A')).toEqual({ status: 'stale' });
  });

  it('removes the whole database on clear', async () => {
    const idb = fakeIndexedDB();
    const s = createYouStorage(() => idb);
    await s.save(aggregate('key-A'));
    expect(idb.has(DB_NAME)).toBe(true);
    expect(await s.clear()).toBe(true);
    expect(idb.has(DB_NAME)).toBe(false);
    expect(await s.load('key-A')).toEqual({ status: 'none' });
  });

  it('reports unavailable storage instead of throwing', async () => {
    const s = createYouStorage(() => null);
    expect(await s.save(aggregate('k'))).toBe(false);
    expect(await s.load('k')).toEqual({ status: 'unavailable' });
    expect(await s.clear()).toBe(false);
  });

  it('keeps separate saves independent: a second save replaces the first', async () => {
    const idb = fakeIndexedDB();
    const s = createYouStorage(() => idb);
    await s.save(aggregate('key-A'));
    const b = aggregate('key-A');
    b.artists = [{ node: 9, plays: 1, minutes: null, firstMs: null, lastMs: null, years: {} }];
    await s.save(b);
    const r = await s.load('key-A');
    expect(r.status === 'ok' && r.aggregate.artists.map((a) => a.node)).toEqual([9]);
  });
});
