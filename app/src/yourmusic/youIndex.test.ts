import { describe, expect, it } from 'vitest';
import { KIND_ARTIST, KIND_GENRE } from '../data/types';
import { buildYouWeights } from '../you/weights';
import { aggregate, artist, graph, NAMES } from './fixtures';
import { createYouIndex } from './youIndex';
import { GENRE_COUNTING_NOTE, formatHours, youBlockFor } from './youBlock';

const nameOf = (i: number): string | null => NAMES[i] ?? null;
const ts = (y: number, m = 5): number => Date.UTC(y, m, 10, 12);

function build(artists = [artist(2, 10, { minutes: 90, firstMs: ts(2015), lastMs: ts(2024) }), artist(3, 40, { minutes: 600, firstMs: ts(2012), lastMs: ts(2026) }), artist(4, 10)]) {
  const agg = aggregate(artists);
  return createYouIndex(agg, buildYouWeights(agg, graph), graph);
}

describe('your index', () => {
  it('ranks artists by plays, sharing a rank between equal plays', () => {
    const idx = build();
    expect(idx.artist(3)).toMatchObject({ rank: 1, of: 3 });
    expect(idx.artist(2)).toMatchObject({ rank: 2 });
    expect(idx.artist(4)).toMatchObject({ rank: 2 });
  });
  it('leaves hours and years absent, not zero, when the data had none', () => {
    const a = build().artist(4);
    expect(a).toMatchObject({ plays: 10, hours: null, firstYear: null, lastYear: null });
  });
  it('reads years in UTC', () => {
    const idx = build([artist(2, 1, { firstMs: Date.UTC(2019, 11, 31, 23, 59), lastMs: Date.UTC(2020, 0, 1, 0, 1) })]);
    expect(idx.artist(2)).toMatchObject({ firstYear: 2019, lastYear: 2020 });
  });
  it('returns null for a node that is not in the data, or the wrong kind', () => {
    const idx = build();
    expect(idx.artist(5)).toBeNull();
    expect(idx.artist(0)).toBeNull();
    expect(idx.genre(2)).toBeNull();
  });
  it('gives each genre its plays, artist count and top artists, heaviest first', () => {
    const idx = build();
    expect(idx.genre(0)).toEqual({ plays: 50, artists: 2, top: [{ node: 3, plays: 40 }, { node: 2, plays: 10 }] });
    expect(idx.genre(1)).toEqual({ plays: 50, artists: 2, top: [{ node: 3, plays: 40 }, { node: 4, plays: 10 }] });
  });
  it('lists at most the top three artists of a genre', () => {
    const idx = createYouIndex(aggregate([artist(2, 5), artist(3, 4), artist(4, 3)]), buildYouWeights(aggregate([artist(2, 5), artist(3, 4), artist(4, 3)]), graph), graph, 10, 2);
    expect(idx.genre(1)?.top).toHaveLength(2);
  });
  it('keeps top lists in order and sized', () => {
    const idx = build();
    expect(idx.topArtists.map((t) => t.node)).toEqual([3, 2, 4]);
    expect(idx.topGenres.map((t) => t.node)).toEqual([0, 1]);
    expect(build().artistCount).toBe(3);
  });
});

describe('the "You" block', () => {
  it('shows plays, time, first and last year and the rank for an artist', () => {
    const b = youBlockFor(3, KIND_ARTIST, build(), nameOf);
    expect(b?.rows).toEqual([['Plays', '40'], ['Time listened', '10 hours'], ['First played', '2012'], ['Last played', '2026'], ['Rank among your artists', '1 of 3']]);
  });
  it('leaves out rows the data cannot fill rather than showing zeros', () => {
    const b = youBlockFor(4, KIND_ARTIST, build(), nameOf);
    expect(b?.rows.map((r) => r[0])).toEqual(['Plays', 'Rank among your artists']);
  });
  it('says plainly when an artist is not in the data', () => {
    expect(youBlockFor(5, KIND_ARTIST, build(), nameOf)).toEqual({ rows: [], note: 'Not in your listening data.' });
  });
  it('shows plays through your artists, how many, and the top artists for a genre', () => {
    const b = youBlockFor(0, KIND_GENRE, build(), nameOf);
    expect(b?.rows).toEqual([['Plays through your artists', '50'], ['Your artists in it', '2']]);
    expect(b?.artists).toEqual([{ node: 3, name: 'Bo', value: '40 plays' }, { node: 2, name: 'Ann', value: '10 plays' }]);
    expect(b?.artistsHeading).toBe('Your top 2 artists here');
    expect(b?.note).toBe(GENRE_COUNTING_NOTE);
  });
  it('falls back to a placeholder name while names are not loaded', () => {
    expect(youBlockFor(0, KIND_GENRE, build(), () => null)?.artists?.[0]?.name).toBe('Artist 3');
  });
  it('says plainly when none of your artists are in a genre', () => {
    const idx = build([artist(5 - 1, 3)]);
    expect(youBlockFor(0, KIND_GENRE, idx, nameOf)).toEqual({ rows: [], note: 'None of your artists are linked to this genre.' });
  });
  it('shows nothing when there is no data', () => {
    expect(youBlockFor(3, KIND_ARTIST, null, nameOf)).toBeNull();
    expect(youBlockFor(0, KIND_GENRE, null, nameOf)).toBeNull();
  });
});

describe('hours text', () => {
  it('uses one decimal under ten hours and whole numbers above', () => {
    expect(formatHours(1.5)).toBe('1.5 hours');
    expect(formatHours(9.96)).toBe('10 hours');
    expect(formatHours(1234.4)).toBe('1,234 hours');
    expect(formatHours(0)).toBe('0 hours');
    expect(formatHours(1)).toBe('1 hour');
    expect(formatHours(2)).toBe('2 hours');
  });
});
