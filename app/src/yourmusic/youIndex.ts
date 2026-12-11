import { EdgeType, KIND_ARTIST, KIND_GENRE } from '../data/types';
import type { Graph } from '../data/graph';
import type { YouWeights } from '../you/weights';
import type { YouAggregate, YouArtist } from '../you/types';

/** What the panel and the selection block need to look up: ranks, top lists and per-genre top artists. */

export type IndexGraph = Pick<Graph, 'count' | 'nodes' | 'edges' | 'adjStart' | 'adjEdges'>;

export interface ArtistInfo {
  plays: number;
  /** Null when the data carried no durations (absent, not zero). */
  hours: number | null;
  firstYear: number | null;
  lastYear: number | null;
  /** Competition rank among the visitor's artists (equal plays share a rank). */
  rank: number;
  of: number;
}

export interface GenreInfo {
  plays: number;
  artists: number;
  top: { node: number; plays: number }[];
}

export interface YouIndex {
  topGenres: { node: number; plays: number; artists: number }[];
  topArtists: { node: number; plays: number }[];
  artistCount: number;
  artist(node: number): ArtistInfo | null;
  genre(node: number): GenreInfo | null;
}

const yearOf = (ms: number | null): number | null => (ms === null ? null : new Date(ms).getUTCFullYear());

export function createYouIndex(aggregate: YouAggregate, weights: YouWeights, graph: IndexGraph, listSize = 10, topPerGenre = 3): YouIndex {
  const sorted = [...aggregate.artists].sort((a, b) => b.plays - a.plays || a.node - b.node);
  const byNode = new Map<number, { art: YouArtist; rank: number }>();
  let rank = 0;
  sorted.forEach((a, i) => {
    if (i === 0 || a.plays !== (sorted[i - 1] as YouArtist).plays) rank = i + 1;
    byNode.set(a.node, { art: a, rank });
  });
  const genreByNode = new Map(weights.genres.map((g) => [g.node, g]));
  return {
    topGenres: weights.genres.slice(0, listSize).map((g) => ({ node: g.node, plays: g.plays, artists: g.artists })),
    topArtists: sorted.slice(0, listSize).map((a) => ({ node: a.node, plays: a.plays })),
    artistCount: sorted.length,
    artist(node) {
      const hit = byNode.get(node);
      if (!hit || graph.nodes.kind[node] !== KIND_ARTIST) return null;
      const { art } = hit;
      return { plays: art.plays, hours: art.minutes === null ? null : art.minutes / 60, firstYear: yearOf(art.firstMs), lastYear: yearOf(art.lastMs), rank: hit.rank, of: sorted.length };
    },
    genre(node) {
      const g = genreByNode.get(node);
      if (!g || graph.nodes.kind[node] !== KIND_GENRE) return null;
      const top: { node: number; plays: number }[] = [];
      for (let k = graph.adjStart[node] as number; k < (graph.adjStart[node + 1] as number); k++) {
        const e = graph.adjEdges[k] as number;
        if (graph.edges.type[e] !== EdgeType.ArtistGenre) continue;
        const hit = byNode.get(graph.edges.pairs[2 * e + 1] as number);
        if (hit) top.push({ node: hit.art.node, plays: hit.art.plays });
      }
      top.sort((a, b) => b.plays - a.plays || a.node - b.node);
      return { plays: g.plays, artists: g.artists, top: top.slice(0, topPerGenre) };
    },
  };
}
