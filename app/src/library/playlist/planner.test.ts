import { describe, expect, it } from 'vitest';
import { buildGraph } from '../../data/graph';
import { EdgeType, type NodeColumns, type RawBundle } from '../../data/types';
import { decodeAlbums } from '../../listen/albumData';
import { TEST_MANIFEST } from '../../testing/fixtures';
import { DEFAULT_LIMIT, MAX_LIMIT, MAX_SEEDS, planPlaylist } from './planner';

/**
 * Genres: 0 rock, 1 punk (child of rock), 2 pop punk (child of punk), 3 jazz, 4 polka (no artists).
 * Artists: 5 A (rock), 6 B (punk), 7 C (pop punk and jazz), 8 D (jazz, no albums), 9 E (rock and jazz).
 * 5 influenced 6.
 */
function graph() {
  const n = 10;
  const kind = new Uint8Array(n).fill(1);
  kind.fill(0, 0, 5);
  const nodes: NodeColumns = {
    x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), size: new Float32Array(n),
    year: new Int16Array(n).fill(1990), degree: new Uint16Array(n), family: new Uint8Array(n), kind,
    yearKind: new Uint8Array(n), flags: new Uint8Array(n), depth: new Uint8Array(n),
    parent: new Int32Array(n).fill(-1), anchor: new Int32Array(n).fill(-1),
  };
  const edges: [number, number, number][] = [
    [0, 1, EdgeType.Subgenre],
    [1, 2, EdgeType.Subclass],
    [0, 5, EdgeType.ArtistGenre],
    [1, 6, EdgeType.ArtistGenre],
    [2, 7, EdgeType.ArtistGenre],
    [3, 7, EdgeType.ArtistGenre],
    [3, 8, EdgeType.ArtistGenre],
    [0, 9, EdgeType.ArtistGenre],
    [3, 9, EdgeType.ArtistGenre],
    [5, 6, EdgeType.ArtistInfluence],
  ];
  const raw: RawBundle = {
    manifest: TEST_MANIFEST,
    nodes,
    edges: {
      pairs: Uint32Array.from(edges.flatMap(([a, b]) => [a, b])),
      type: Uint8Array.from(edges.map((e) => e[2])),
      sources: new Uint8Array(edges.length),
      flags: new Uint8Array(edges.length),
    },
  };
  return buildGraph(raw);
}

/** 8 albums. Artist slots start at node 5: A [0,1,2], B [3,6], C [4], D none, E [5]. Start-here: punk [6], jazz [7]. */
function albums() {
  const n = 8;
  return decodeAlbums({
    format: 'music-visual-albums',
    formatVersion: 1,
    albums: {
      mbid: Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`),
      title: Array.from({ length: n }, (_, i) => `Album ${i}`),
      year: [1970, 1971, 1972, 1980, 1990, 2000, 1981, 1960],
      upc: new Array(n).fill(null),
      spotify: new Array(n).fill(null),
      apple: new Array(n).fill(null),
      tidal: new Array(n).fill(null),
      youtube: new Array(n).fill(null),
    },
    artists: { firstNode: 5, start: [0, 3, 5, 6, 6, 7], albums: [0, 1, 2, 3, 6, 4, 5] },
    genres: { nodes: [1, 3], start: [0, 1, 2], albums: [6, 7] },
  });
}

const g = graph();
const a = albums();
const ids = (r: { items: { album: number }[] }) => r.items.map((i) => i.album);

describe('planPlaylist', () => {
  it('returns an empty plan for no selection, and ignores nodes that do not exist', () => {
    expect(planPlaylist(g, a, []).items).toEqual([]);
    expect(planPlaylist(g, a, [-1, 99, 1.5, Number.NaN]).items).toEqual([]);
  });

  it('widens a genre to its subgenres and lists artists of all of them', () => {
    const r = planPlaylist(g, a, [0], { limit: 100, perArtist: 5 });
    expect(r.genres).toBe(3);
    // Artists A, B, C and E have albums; D has none and is only counted.
    expect(new Set(r.items.filter((i) => i.reason === 'genre').map((i) => i.via))).toEqual(new Set([5, 6, 7, 9]));
    expect(r.candidates).toBe(4);
    expect(r.withoutAlbums).toBe(0);
    expect(r.short).toBe(true);
  });

  it('keeps to the depth asked for', () => {
    const r = planPlaylist(g, a, [0], { limit: 100, depth: 1 });
    expect(r.genres).toBe(2);
    expect(r.items.some((i) => i.via === 7 && i.reason === 'genre')).toBe(false);
    expect(planPlaylist(g, a, [0], { limit: 100, depth: 0 }).genres).toBe(1);
  });

  it('counts candidate artists with no albums', () => {
    const r = planPlaylist(g, a, [3], { limit: 100 });
    expect(r.withoutAlbums).toBe(1);
    expect(r.items.some((i) => i.via === 8)).toBe(false);
  });

  it('puts selected artists first, then influence, then what the genres bring', () => {
    const r = planPlaylist(g, a, [5, 1], { limit: 100, perArtist: 1 });
    const reasons = r.items.map((i) => i.reason);
    expect(reasons.indexOf('selected')).toBe(0);
    expect(reasons.indexOf('selected')).toBeLessThan(reasons.indexOf('influence'));
    expect(reasons.indexOf('influence')).toBeLessThan(reasons.indexOf('start-here'));
    expect(reasons.indexOf('influence')).toBeLessThan(reasons.indexOf('genre'));
    // Artist 5's own first album, then artist 6 by influence (also in punk), then punk's start-here album.
    expect(r.items.slice(0, 3).map((i) => [i.album, i.reason])).toEqual([[0, 'selected'], [3, 'influence'], [6, 'start-here']]);
  });

  it('ranks an artist reached from several selected genres above one reached from a single genre', () => {
    // E is in rock and jazz; A is in rock only; D has no albums.
    const r = planPlaylist(g, a, [0, 3], { limit: 100, perArtist: 1 });
    const genre = r.items.filter((i) => i.reason === 'genre').map((i) => i.via);
    expect(genre.indexOf(9)).toBeLessThan(genre.indexOf(5));
    // C is in jazz and, through pop punk, rock: also shared.
    expect(genre.indexOf(7)).toBeLessThan(genre.indexOf(5));
  });

  it('ranks what a genre brings by notability (lower node index first), however deep in the subgenres it sits', () => {
    const r = planPlaylist(g, a, [0], { limit: 100, perArtist: 1 });
    // E (node 9) is in rock itself, but B (6) and C (7), further down, are more notable.
    expect(r.items.filter((i) => i.reason === 'genre').map((i) => i.via)).toEqual([5, 6, 7, 9]);
  });

  it('mixes start-here albums in with the genre artists by notability, rather than listing them first', () => {
    const r = planPlaylist(g, a, [0], { limit: 100, perArtist: 1 });
    // Punk's start-here album (6) is by B (node 6): it sits after A's album (A is more notable) and just before B's own, not at the front.
    expect(r.items.map((i) => i.album).slice(0, 3)).toEqual([0, 6, 3]);
    expect(r.items.find((i) => i.album === 6)?.reason).toBe('start-here');
  });

  it('plans ten albums unless asked for another number', () => {
    expect(DEFAULT_LIMIT).toBe(10);
  });

  it('deals albums out in rounds and caps what one artist adds', () => {
    const wide = planPlaylist(g, a, [0], { limit: 100, perArtist: 3 });
    // A has three albums but does not fill the opening: the first round gives every source one album.
    const opening = wide.items.slice(0, 4).map((i) => i.via);
    expect(new Set(opening).size).toBe(opening.length);
    expect(planPlaylist(g, a, [0], { limit: 100, perArtist: 1 }).items.filter((i) => i.via === 5)).toHaveLength(1);
  });

  it('lists an album once, under the strongest reason that found it', () => {
    const r = planPlaylist(g, a, [1], { limit: 100, perArtist: 2 });
    const six = r.items.filter((i) => i.album === 6);
    expect(six).toHaveLength(1);
    expect(six[0]?.reason).toBe('start-here');
    expect(new Set(ids(r)).size).toBe(r.items.length);
  });

  it('stops at the limit and clamps silly limits', () => {
    expect(planPlaylist(g, a, [0], { limit: 2 }).items).toHaveLength(2);
    expect(planPlaylist(g, a, [0], { limit: 2 }).short).toBe(false);
    expect(planPlaylist(g, a, [0], { limit: 0 }).items).toHaveLength(1);
    expect(planPlaylist(g, a, [0], { limit: Number.NaN }).items.length).toBeGreaterThan(0);
    expect(planPlaylist(g, a, [0], { limit: 1e9 }).items.length).toBeLessThanOrEqual(MAX_LIMIT);
  });

  it('is the same for the same input, whatever order the selection is in', () => {
    expect(ids(planPlaylist(g, a, [0, 3], { limit: 100 }))).toEqual(ids(planPlaylist(g, a, [3, 0], { limit: 100 })));
  });

  it('reports a selection with no artists as short rather than failing', () => {
    const r = planPlaylist(g, a, [4]);
    expect(r.items).toEqual([]);
    expect(r.short).toBe(true);
  });

  it('reads at most MAX_SEEDS selected nodes and says so', () => {
    const n = MAX_SEEDS + 10;
    const nodes: NodeColumns = {
      x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), size: new Float32Array(n),
      year: new Int16Array(n), degree: new Uint16Array(n), family: new Uint8Array(n), kind: new Uint8Array(n),
      yearKind: new Uint8Array(n), flags: new Uint8Array(n), depth: new Uint8Array(n),
      parent: new Int32Array(n).fill(-1), anchor: new Int32Array(n).fill(-1),
    };
    const lone = buildGraph({ manifest: TEST_MANIFEST, nodes, edges: { pairs: new Uint32Array(0), type: new Uint8Array(0), sources: new Uint8Array(0), flags: new Uint8Array(0) } });
    const all = Array.from({ length: n }, (_, i) => i);
    expect(planPlaylist(lone, a, all).truncated).toBe(true);
    expect(planPlaylist(lone, a, all.slice(0, MAX_SEEDS)).truncated).toBe(false);
  });

  it('leaves out albums the caller cannot use, and moves on to the next one', () => {
    const r = planPlaylist(g, a, [5], { limit: 100, perArtist: 1, usable: (album) => album !== 0 });
    // A's first album is not usable, so its next one stands in.
    expect(r.items[0]).toMatchObject({ album: 1, via: 5 });
    expect(ids(r)).not.toContain(0);
  });

  describe('with a library', () => {
    // Artists A (5) and E (9) are in the library.
    const weights = new Float32Array(10);
    weights[5] = 1;
    weights[9] = 0.7;

    it('marks familiar albums, and nothing is familiar without a library', () => {
      const r = planPlaylist(g, a, [0], { limit: 100, perArtist: 1, library: weights });
      expect(r.items.filter((i) => i.familiar).map((i) => i.via).sort()).toEqual([5, 9]);
      expect(planPlaylist(g, a, [0], { limit: 100 }).items.some((i) => i.familiar)).toBe(false);
    });

    it('alternates new and familiar albums at the default share', () => {
      const r = planPlaylist(g, a, [0], { limit: 4, perArtist: 1, library: weights });
      expect(r.items.map((i) => i.familiar)).toEqual([false, true, false, true]);
    });

    it('follows the requested share and lets either kind fill the gap when the other runs out', () => {
      const onlyNew = planPlaylist(g, a, [0], { limit: 3, perArtist: 1, library: weights, newShare: 1 });
      expect(onlyNew.items.every((i) => !i.familiar)).toBe(true);
      const onlyKnown = planPlaylist(g, a, [0], { limit: 2, perArtist: 1, library: weights, newShare: 0 });
      expect(onlyKnown.items.every((i) => i.familiar)).toBe(true);
      // Only two familiar albums exist at one per artist, so asking for four takes new ones too.
      const filled = planPlaylist(g, a, [0], { limit: 4, perArtist: 1, library: weights, newShare: 0 });
      expect(filled.items).toHaveLength(4);
      expect(filled.items.slice(0, 2).every((i) => i.familiar)).toBe(true);
    });

    it('keeps plan order within each kind', () => {
      const r = planPlaylist(g, a, [0], { limit: 100, perArtist: 1, library: weights });
      const fresh = r.items.filter((i) => !i.familiar).map((i) => i.via);
      // Punk's start-here album (via the genre), then B and C.
      expect(fresh).toEqual([1, 6, 7]);
    });
  });
});
