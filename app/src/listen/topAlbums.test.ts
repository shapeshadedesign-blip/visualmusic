import { describe, expect, it } from 'vitest';
import { buildGraph } from '../data/graph';
import { EdgeType, type NodeColumns, type RawBundle } from '../data/types';
import { TEST_MANIFEST } from '../testing/fixtures';
import { decodeAlbums } from './albumData';
import { topAlbumsOfGenre } from './topAlbums';

/** Genres 0 rock, 1 punk (child of rock), 2 empty. Artists 3 A (rock), 4 B (punk), 5 C (rock), 6 D (rock, no albums). */
function graph() {
  const n = 7;
  const kind = new Uint8Array(n).fill(1);
  kind.fill(0, 0, 3);
  const nodes: NodeColumns = {
    x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), size: new Float32Array(n),
    year: new Int16Array(n).fill(1990), degree: new Uint16Array(n), family: new Uint8Array(n), kind,
    yearKind: new Uint8Array(n), flags: new Uint8Array(n), depth: new Uint8Array(n),
    parent: new Int32Array(n).fill(-1), anchor: new Int32Array(n).fill(-1),
  };
  const edges: [number, number, number][] = [[0, 1, EdgeType.Subgenre], [0, 3, EdgeType.ArtistGenre], [1, 4, EdgeType.ArtistGenre], [0, 5, EdgeType.ArtistGenre], [0, 6, EdgeType.ArtistGenre]];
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

/** Artist slots start at node 3: A [0, 1], B [2], C [3], D none. Start-here for punk: album 2 (also B's). */
function albums() {
  const n = 4;
  return decodeAlbums({
    format: 'music-visual-albums',
    formatVersion: 1,
    albums: {
      mbid: Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`),
      title: Array.from({ length: n }, (_, i) => `Album ${i}`),
      year: [1970, 1971, 1980, 1990],
      upc: new Array(n).fill(null), spotify: new Array(n).fill(null), apple: new Array(n).fill(null),
      tidal: new Array(n).fill(null), youtube: new Array(n).fill(null),
    },
    artists: { firstNode: 3, start: [0, 2, 3, 4, 4], albums: [0, 1, 2, 3] },
    genres: { nodes: [1], start: [0, 1], albums: [2] },
  });
}

const g = graph();
const a = albums();

describe('topAlbumsOfGenre', () => {
  it('lists one album per artist, the most notable artist first, with the artist as owner', () => {
    const top = topAlbumsOfGenre(g, a, 0);
    // A (node 3) first with its first album, then B (4, in a subgenre) and C (5); D has no albums.
    expect(top.map((t) => [t.album, t.owner])).toEqual([[0, 3], [2, 4], [3, 5]]);
  });

  it('stops at the limit', () => {
    expect(topAlbumsOfGenre(g, a, 0, 2)).toHaveLength(2);
  });

  it('credits the owner of a start-here album, not the genre', () => {
    const top = topAlbumsOfGenre(g, a, 1);
    expect(top.map((t) => [t.album, t.owner])).toEqual([[2, 4]]);
  });

  it('is empty for a genre with no artists that have albums', () => {
    expect(topAlbumsOfGenre(g, a, 2)).toEqual([]);
  });

  it('asks for ten by default', () => {
    expect(topAlbumsOfGenre(g, a, 0).length).toBeLessThanOrEqual(10);
  });
});
