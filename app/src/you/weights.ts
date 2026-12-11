import type { Graph } from '../data/graph';
import { EdgeType, KIND_ARTIST, KIND_GENRE } from '../data/types';
import { bundleKeyOf } from './matcher';
import type { YouAggregate } from './types';

export interface GenreWeight {
  node: number;
  /** Sum of the plays of the matched artists linked to this genre. */
  plays: number;
  /** How many matched artists are linked to it. */
  artists: number;
}

export interface YouWeights {
  /**
   * One value per bundle node, in node order: the artist's total plays for a matched artist, the genre weight for a
   * genre, 0 for everything else. Plain counts: scaling (for example a square root) is up to the map layer.
   */
  node: Float32Array;
  /** Genres with a weight above 0, heaviest first. */
  genres: GenreWeight[];
  /** Largest value among artist nodes and among genre nodes, for scaling each kind on its own. */
  maxArtist: number;
  maxGenre: number;
}

/**
 * Genre weight = the sum, over the matched artists with an artist-to-genre edge to the genre, of the artist's
 * plays. An artist with several genres counts in full in each of them (so genre weights add up to more than the
 * total plays), and only direct edges count: nothing is passed up to parent genres.
 * Throws when the aggregate was matched against a different bundle, because its node indices would be wrong.
 */
export function buildYouWeights(aggregate: YouAggregate, graph: Graph): YouWeights {
  if (aggregate.bundleKey !== bundleKeyOf(graph.manifest)) throw new Error('The listening totals were matched against a different data bundle.');
  const { kind } = graph.nodes;
  const node = new Float32Array(graph.count);
  let maxArtist = 0;
  for (const a of aggregate.artists) {
    if (a.node < 0 || a.node >= graph.count || kind[a.node] !== KIND_ARTIST) throw new Error('The listening totals name a node that is not an artist.');
    node[a.node] = a.plays;
    if (a.plays > maxArtist) maxArtist = a.plays;
  }
  const sum = new Float64Array(graph.count);
  const linked = new Uint32Array(graph.count);
  const { pairs, type } = graph.edges;
  for (let e = 0; e < type.length; e++) {
    if (type[e] !== EdgeType.ArtistGenre) continue;
    const genre = pairs[2 * e] as number;
    const w = node[pairs[2 * e + 1] as number] as number;
    if (w > 0 && kind[genre] === KIND_GENRE) {
      sum[genre] = (sum[genre] as number) + w;
      linked[genre] = (linked[genre] as number) + 1;
    }
  }
  const genres: GenreWeight[] = [];
  let maxGenre = 0;
  for (let g = 0; g < graph.genreCount; g++) {
    const plays = sum[g] as number;
    if (plays <= 0) continue;
    node[g] = plays;
    genres.push({ node: g, plays, artists: linked[g] as number });
    if (plays > maxGenre) maxGenre = plays;
  }
  genres.sort((a, b) => b.plays - a.plays || a.node - b.node);
  return { node, genres, maxArtist, maxGenre };
}
