import { describe, expect, it } from 'vitest';
import type { Labels } from '../data/labels';
import { buildGenreIndex, findGenre, GENRE_ALIASES, normaliseGenre } from './genreAlias';
import { buildMatchIndex, matchLibrary, normaliseName, rollupGenres, type GraphView } from './matcher';
import type { LibraryArtist, LibrarySnapshot } from './types';

const MB_RADIOHEAD = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
const MB_ELSEWHERE = '11111111-2222-3333-4444-555555555555';

/** 0 rock music > 1 post-rock > 2 shoegaze; 3 and 4 are two genres both called "new wave". 5..10 are artists. */
const NAMES = ['rock music', 'post-rock', 'shoegaze', 'new wave', 'New Wave', 'Radiohead', 'Björk', 'The The', 'Mono', 'Mono', 'Sigur Rós', 'Mötley Crüe'];
const KIND = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1];
const labels: Labels = {
  ids: NAMES.map((_, i) => (i < 5 ? `genre:wd:Q${i}` : `artist:mb:${i}`)),
  mbids: [null, null, null, null, null, MB_RADIOHEAD, null, null, null, null, null, null],
  labels: NAMES,
};
const graph: GraphView = {
  count: NAMES.length,
  nodes: {
    kind: KIND,
    parent: [-1, 0, 1, -1, -1, -1, -1, -1, -1, -1, -1, -1],
    anchor: [-1, -1, -1, -1, -1, 0, 1, 2, 1, 2, 1, 0],
  },
};
const index = buildMatchIndex(labels, KIND);

const snap = (...artists: Partial<LibraryArtist>[]): LibrarySnapshot => ({
  source: 'paste',
  takenAt: 0,
  artists: artists.map((a) => ({ name: 'x', mbid: null, weight: 1, origins: [], ...a })),
});

describe('normaliseName', () => {
  it.each([
    ['Björk', 'bjork'],
    ['BJORK', 'bjork'],
    ['Beyoncé', 'beyonce'],
    ['The Beatles', 'beatles'],
    ['the beatles', 'beatles'],
    ['The The', 'the'],
    ['Simon & Garfunkel', 'simon and garfunkel'],
    ['Simon and Garfunkel', 'simon and garfunkel'],
    ["Guns N' Roses", 'guns n roses'],
    ['Guns N’ Roses', 'guns n roses'],
    ['R.E.M.', 'rem'],
    ['  Sigur   Rós ', 'sigur ros'],
    ['Mötley Crüe', 'motley crue'],
    ['Motörhead', 'motorhead'],
    ['Ásgeir', 'asgeir'],
    ['Æon', 'aeon'],
    ['AC/DC', 'ac dc'],
    ['Thee Oh Sees', 'thee oh sees'],
  ])('folds %s to %s', (raw, folded) => {
    expect(normaliseName(raw)).toBe(folded);
  });

  it('keeps non-Latin names intact and tells voiced kana apart', () => {
    expect(normaliseName('宇多田ヒカル')).toBe('宇多田ヒカル');
    expect(normaliseName('か')).not.toBe(normaliseName('が'));
    expect(normaliseName('Кино')).toBe('кино');
  });

  it('gives an empty string for a name with nothing in it', () => {
    expect(normaliseName('')).toBe('');
    expect(normaliseName('  !!! ')).toBe('');
  });

  it('cuts absurdly long input before working on it', () => {
    expect(normaliseName('a'.repeat(100_000)).length).toBe(200);
  });
});

describe('matchLibrary', () => {
  it('matches by normalised name, whatever the accents and case', () => {
    const r = matchLibrary(snap({ name: 'bjork' }, { name: 'THE RADIOHEAD' }, { name: 'sigur ros' }, { name: 'Unknown Band' }), index);
    expect(r.coverage).toEqual({ total: 4, matched: 3, genres: 0, ambiguous: 0, unmatched: 1, unnamed: 0 });
    expect([...r.artists.keys()].sort((a, b) => a - b)).toEqual([5, 6, 10]);
  });

  it('matches an artist whose map name has accents from a plain spelling, and a "The" name without it', () => {
    const r = matchLibrary(snap({ name: 'Motley Crue' }, { name: 'The The' }, { name: 'Radiohead' }), index);
    expect(r.coverage.matched).toBe(3);
  });

  it('skips a name that fits more than one artist, and counts it', () => {
    const r = matchLibrary(snap({ name: 'Mono' }, { name: 'MONO' }, { name: 'Radiohead' }), index);
    expect(r.coverage).toEqual({ total: 3, matched: 1, genres: 0, ambiguous: 2, unmatched: 0, unnamed: 0 });
    expect(r.artists.has(8) || r.artists.has(9)).toBe(false);
  });

  it('counts unnamed artists, whatever their weight or origin', () => {
    const r = matchLibrary(snap({ name: '' }, { name: '   ' }, { name: '!!!' }, { name: undefined as unknown as string }), index);
    expect(r.coverage).toEqual({ total: 4, matched: 0, genres: 0, ambiguous: 0, unmatched: 0, unnamed: 4 });
  });

  it('prefers a MusicBrainz id over the name, and falls back to the name when the id is unknown', () => {
    const r = matchLibrary(snap({ name: 'Something else entirely', mbid: MB_RADIOHEAD.toUpperCase() }, { name: 'Björk', mbid: MB_ELSEWHERE }, { name: 'Mono', mbid: 'not-a-uuid' }), index);
    expect([...r.artists.keys()].sort()).toEqual([5, 6]);
    expect(r.coverage.ambiguous).toBe(1);
  });

  it('adds the weights of entries that name one artist, and counts each entry', () => {
    const r = matchLibrary(snap({ name: 'Björk', weight: 2 }, { name: 'bjork', weight: 3 }), index);
    expect(r.artists.get(6)).toBe(5);
    expect(r.coverage.matched).toBe(2);
  });

  it('replaces a weight that is zero, negative, NaN or missing with 1', () => {
    const r = matchLibrary(snap({ name: 'Björk', weight: Number.NaN }, { name: 'Radiohead', weight: -3 }, { name: 'Sigur Rós', weight: 0 }), index);
    expect([...r.artists.values()]).toEqual([1, 1, 1]);
  });

  it('keeps counts that add up', () => {
    const r = matchLibrary(snap({ name: 'Björk' }, { name: 'Mono' }, { name: 'Nobody' }, { name: '' }, { name: 'shoegaze' }), index, { genreLines: true });
    const c = r.coverage;
    expect(c.matched + c.genres + c.ambiguous + c.unmatched + c.unnamed).toBe(c.total);
  });

  it('reads an entry as a genre only when asked, only when no artist fits, and never an ambiguous genre', () => {
    const entries = [{ name: 'Shoegaze' }, { name: 'post rock' }, { name: 'New Wave' }, { name: 'Björk' }];
    const off = matchLibrary(snap(...entries), index);
    expect(off.coverage.genres).toBe(0);
    expect(off.coverage.unmatched).toBe(3);
    const on = matchLibrary(snap(...entries), index, { genreLines: true });
    expect(on.coverage).toMatchObject({ matched: 1, genres: 2, unmatched: 1 });
    expect([...on.genres.keys()].sort()).toEqual([1, 2]);
  });

  it('handles an empty snapshot', () => {
    const r = matchLibrary(snap(), index);
    expect(r.coverage.total).toBe(0);
    expect(r.artists.size).toBe(0);
  });
});

describe('rollupGenres', () => {
  const match = (names: string[], weights: number[] = []) => matchLibrary(snap(...names.map((name, i) => ({ name, weight: weights[i] ?? 1 }))), index);

  it('counts an artist towards its anchor genre in full and towards ancestors at half, quarter and so on', () => {
    // Björk anchors at post-rock (1); its parent is rock music (0).
    const w = rollupGenres(graph, match(['Björk']));
    expect(w[1]).toBeCloseTo(1, 5);
    expect(w[0]).toBeCloseTo(Math.sqrt(0.5), 5);
    expect(w[2]).toBe(0);
  });

  it('leaves everything outside the library at zero', () => {
    const w = rollupGenres(graph, match(['Björk']));
    expect([3, 4, 5, 7, 8, 9, 10, 11].map((i) => w[i])).toEqual(new Array(8).fill(0));
  });

  it('gives the busiest genre intensity 1, scaled by square root for the rest', () => {
    // Three artists on post-rock (Björk, Sigur Rós) and shoegaze (The The), plus Radiohead at rock music.
    const w = rollupGenres(graph, match(['Björk', 'Sigur Rós', 'The The']));
    const max = Math.max(...Array.from(w).filter((_, i) => KIND[i] === 0));
    expect(max).toBe(1);
    expect(w[2]).toBeGreaterThan(0);
    expect(w[2]).toBeLessThan(1);
  });

  it('puts matched artists between the floor and 1, the heaviest highest', () => {
    const w = rollupGenres(graph, match(['Björk', 'Sigur Rós'], [4, 1]));
    expect(w[6]).toBeCloseTo(1, 5);
    expect(w[10]).toBeCloseTo(0.5 + 0.5 * Math.sqrt(0.25), 5);
    expect(w[10] as number).toBeGreaterThanOrEqual(0.5);
  });

  it('credits a genre named directly, and its ancestors', () => {
    const w = rollupGenres(graph, matchLibrary(snap({ name: 'shoegaze' }), index, { genreLines: true }));
    expect(w[2]).toBe(1);
    expect(w[1]).toBeGreaterThan(0);
    expect(w[0]).toBeGreaterThan(0);
  });

  it('does not loop on a parent cycle', () => {
    const cyclic: GraphView = { ...graph, nodes: { ...graph.nodes, parent: [1, 0, 1, -1, -1, -1, -1, -1, -1, -1, -1, -1] } };
    const w = rollupGenres(cyclic, match(['Björk']));
    expect(Number.isFinite(w[0])).toBe(true);
  });

  it('is all zeros for an empty match', () => {
    expect(Array.from(rollupGenres(graph, match([])))).toEqual(new Array(NAMES.length).fill(0));
  });

  it('ignores an artist without an anchor genre but still marks the artist', () => {
    const noAnchor: GraphView = { ...graph, nodes: { ...graph.nodes, anchor: new Array<number>(NAMES.length).fill(-1) } };
    const w = rollupGenres(noAnchor, match(['Björk']));
    expect(w[6]).toBe(1);
    expect(w[0]).toBe(0);
  });
});

describe('genre names and aliases', () => {
  it('folds genre names the way the map spells them', () => {
    expect(normaliseGenre('Rock Music')).toBe('rock');
    expect(normaliseGenre('Hip-Hop')).toBe('hip hop');
    expect(normaliseGenre('R&B')).toBe('rhythm and blues');
    expect(normaliseGenre('drum n bass')).toBe('drum and bass');
    expect(normaliseGenre('EDM')).toBe('electronic dance');
    expect(normaliseGenre('  ')).toBe('');
  });

  it('only has aliases whose target is already in folded form, so the lookup cannot miss on spelling', () => {
    for (const [alias, target] of Object.entries(GENRE_ALIASES)) {
      expect(normaliseGenre(target) === target || normaliseGenre(target) === GENRE_ALIASES[target], `${alias} -> ${target}`).toBe(true);
      expect(alias).toBe(alias.toLowerCase());
    }
  });

  it('finds the one genre a name stands for, and nothing for a missing or ambiguous name', () => {
    const g = buildGenreIndex(labels, KIND);
    expect(findGenre(g, 'Post Rock')).toBe(1);
    expect(findGenre(g, 'rock')).toBe(0);
    expect(findGenre(g, 'new wave')).toBeNull();
    expect(findGenre(g, 'polka')).toBeNull();
    expect(findGenre(g, '')).toBeNull();
  });

  it.each(['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__', 'isPrototypeOf'])('does not read "%s" as an alias, an inherited member of the table', (word) => {
    expect(normaliseGenre(word)).toBe(word.toLowerCase().replace(/_/g, ' ').trim());
    expect(typeof normaliseGenre(word)).toBe('string');
    expect(findGenre(buildGenreIndex(labels, KIND), word)).toBeNull();
  });

  it('still reads a real alias', () => {
    expect(normaliseGenre('dnb')).toBe('drum and bass');
  });

  it('does not index artists as genres', () => {
    expect(findGenre(buildGenreIndex(labels, KIND), 'Radiohead')).toBeNull();
  });
});
