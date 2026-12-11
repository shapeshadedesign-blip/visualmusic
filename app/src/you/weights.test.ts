import { describe, expect, it } from 'vitest';
import type { Graph } from '../data/graph';
import { EdgeType, KIND_ARTIST, KIND_GENRE } from '../data/types';
import { TEST_MANIFEST } from '../testing/fixtures';
import { bundleKeyOf } from './matcher';
import type { YouAggregate, YouArtist } from './types';
import { buildYouWeights } from './weights';

// Nodes: 0 rock, 1 punk (genres); 2 A, 3 B, 4 C, 5 D (artists).
// artist_genre edges are (genre, artist): A in rock, B in rock and punk, C in punk, D in nothing. A genre-to-genre edge must not count.
const manifest = { ...TEST_MANIFEST, files: [{ name: 'nodes.bin', bytes: 1, sha256: 'abc', rows: 6 }], counts: { ...TEST_MANIFEST.counts, nodes: 6, genres: 2, artists: 4 } };
const pairs = Uint32Array.of(0, 2, 0, 3, 1, 3, 1, 4, 0, 1);
const type = Uint8Array.of(EdgeType.ArtistGenre, EdgeType.ArtistGenre, EdgeType.ArtistGenre, EdgeType.ArtistGenre, EdgeType.Subgenre);
const graph = { manifest, count: 6, genreCount: 2, nodes: { kind: Uint8Array.of(KIND_GENRE, KIND_GENRE, KIND_ARTIST, KIND_ARTIST, KIND_ARTIST, KIND_ARTIST) }, edges: { pairs, type } } as unknown as Graph;

const artist = (node: number, plays: number): YouArtist => ({ node, plays, minutes: null, firstMs: null, lastMs: null, years: {} });
const agg = (artists: YouArtist[], bundleKey = bundleKeyOf(manifest)): YouAggregate => ({ format: 'music-visual-you', version: 1, bundleKey, artists, summary: {} as YouAggregate['summary'] });

describe('buildYouWeights', () => {
  it('gives matched artists their plays and genres the sum over their artist-genre edges', () => {
    const w = buildYouWeights(agg([artist(2, 10), artist(3, 4), artist(4, 1)]), graph);
    expect(Array.from(w.node)).toEqual([14, 5, 10, 4, 1, 0]);
    expect(w.genres).toEqual([{ node: 0, plays: 14, artists: 2 }, { node: 1, plays: 5, artists: 2 }]);
    expect(w).toMatchObject({ maxArtist: 10, maxGenre: 14 });
  });

  it('counts an artist in full in every genre it belongs to', () => {
    const w = buildYouWeights(agg([artist(3, 7)]), graph);
    expect(w.node[0]).toBe(7);
    expect(w.node[1]).toBe(7);
  });

  it('leaves unmatched artists, genres without matched artists and genre-to-genre edges at 0', () => {
    const w = buildYouWeights(agg([artist(5, 3)]), graph);
    expect(Array.from(w.node)).toEqual([0, 0, 0, 0, 0, 3]);
    expect(w.genres).toEqual([]);
    expect(buildYouWeights(agg([]), graph).maxGenre).toBe(0);
  });

  it('refuses totals matched against another bundle, and a node that is not an artist', () => {
    expect(() => buildYouWeights(agg([artist(2, 1)], 'other-bundle'), graph)).toThrow(/different data bundle/);
    expect(() => buildYouWeights(agg([artist(0, 1)]), graph)).toThrow(/not an artist/);
    expect(() => buildYouWeights(agg([artist(99, 1)]), graph)).toThrow(/not an artist/);
  });
});
