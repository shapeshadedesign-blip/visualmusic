import { buildAdjacency, type Graph } from '../data/graph';
import { EdgeType, KIND_ARTIST, KIND_GENRE } from '../data/types';
import { TEST_MANIFEST } from '../testing/fixtures';
import { bundleKeyOf } from '../you/matcher';
import type { YouAggregate, YouArtist } from '../you/types';

/**
 * A six-node graph for tests: 0 rock and 1 punk (genres); 2 Ann, 3 Bo, 4 Cy, 5 Di (artists).
 * artist_genre edges are (genre, artist): Ann in rock, Bo in rock and punk, Cy in punk, Di in nothing.
 */
export const manifest = { ...TEST_MANIFEST, files: [{ name: 'nodes.bin', bytes: 1, sha256: 'abc', rows: 6 }], counts: { ...TEST_MANIFEST.counts, nodes: 6, genres: 2, artists: 4 } };
const pairs = Uint32Array.of(0, 2, 0, 3, 1, 3, 1, 4, 0, 1);
const type = Uint8Array.of(EdgeType.ArtistGenre, EdgeType.ArtistGenre, EdgeType.ArtistGenre, EdgeType.ArtistGenre, EdgeType.Subgenre);
const { adjStart, adjEdges } = buildAdjacency(6, pairs);
export const graph = {
  manifest,
  count: 6,
  genreCount: 2,
  nodes: { kind: Uint8Array.of(KIND_GENRE, KIND_GENRE, KIND_ARTIST, KIND_ARTIST, KIND_ARTIST, KIND_ARTIST) },
  edges: { pairs, type },
  adjStart,
  adjEdges,
} as unknown as Graph;

export const NAMES = ['Rock', 'Punk', 'Ann', 'Bo', 'Cy', 'Di'];

export const artist = (node: number, plays: number, over: Partial<YouArtist> = {}): YouArtist => ({ node, plays, minutes: null, firstMs: null, lastMs: null, years: {}, ...over });

export const aggregate = (artists: YouArtist[], bundleKey = bundleKeyOf(manifest)): YouAggregate => ({
  format: 'music-visual-you',
  version: 1,
  bundleKey,
  artists,
  summary: {} as YouAggregate['summary'],
});
