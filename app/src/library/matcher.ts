import type { Labels } from '../data/labels';
import { KIND_ARTIST } from '../data/types';
import { buildGenreIndex, findGenre } from './genreAlias';
import { foldText } from './text';
import type { Coverage, LibrarySnapshot } from './types';

/** The folded form of an artist name: see foldText, and a leading "the" is dropped unless nothing else would be left ("The The"). */
export function normaliseName(raw: string): string {
  const folded = foldText(raw);
  const bare = folded.replace(/^the /, '');
  return bare === '' ? folded : bare;
}

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** What the matcher needs from the graph, so tests do not need a full bundle. */
export interface GraphView {
  count: number;
  nodes: { kind: ArrayLike<number>; anchor: ArrayLike<number>; parent: ArrayLike<number> };
}

export interface MatchIndex {
  /** Artist nodes by normalised name. More than one node under a name means the name is ambiguous. */
  byName: Map<string, number[]>;
  byMbid: Map<string, number>;
  /** Genre nodes by normalised genre name (see genreAlias). */
  genres: Map<string, number[]>;
}

/** Built once per session from the lazily loaded labels. Linear in the node count. */
export function buildMatchIndex(labels: Labels, kind: ArrayLike<number>): MatchIndex {
  const byName = new Map<string, number[]>();
  const byMbid = new Map<string, number>();
  const n = Math.min(labels.labels.length, kind.length);
  for (let i = 0; i < n; i++) {
    if (kind[i] !== KIND_ARTIST) continue;
    const label = labels.labels[i];
    if (typeof label === 'string') {
      const key = normaliseName(label);
      if (key !== '') {
        const at = byName.get(key);
        if (at) at.push(i);
        else byName.set(key, [i]);
      }
    }
    const mbid = labels.mbids[i];
    if (typeof mbid === 'string' && MBID.test(mbid)) byMbid.set(mbid, i);
  }
  return { byName, byMbid, genres: buildGenreIndex(labels, kind) };
}

export interface MatchResult {
  /** Summed weight per matched artist node. Two entries that name one artist add up. */
  artists: Map<number, number>;
  /** Summed weight per genre node named directly (paste lines such as "shoegaze"). */
  genres: Map<number, number>;
  coverage: Coverage;
}

export interface MatchOptions {
  /** Let an entry that matches no artist be read as a genre name. For lists a person typed; platform data is never read this way. */
  genreLines?: boolean;
}

function usableWeight(w: unknown): number {
  return typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : 1;
}

function add(map: Map<number, number>, node: number, w: number): void {
  map.set(node, (map.get(node) ?? 0) + w);
}

/**
 * Ties each artist of the snapshot to one artist node: by MusicBrainz id when it is valid and on the map, otherwise
 * by normalised name. A name shared by several nodes is skipped and counted as ambiguous, never guessed.
 */
export function matchLibrary(snapshot: LibrarySnapshot, index: MatchIndex, opts: MatchOptions = {}): MatchResult {
  const artists = new Map<number, number>();
  const genres = new Map<number, number>();
  const coverage: Coverage = { total: snapshot.artists.length, matched: 0, genres: 0, ambiguous: 0, unmatched: 0, unnamed: 0 };
  for (const a of snapshot.artists) {
    const w = usableWeight(a.weight);
    const mbid = typeof a.mbid === 'string' ? a.mbid.toLowerCase() : null;
    const byId = mbid !== null && MBID.test(mbid) ? index.byMbid.get(mbid) : undefined;
    if (byId !== undefined) {
      add(artists, byId, w);
      coverage.matched++;
      continue;
    }
    const name = typeof a.name === 'string' ? normaliseName(a.name) : '';
    if (name === '') {
      coverage.unnamed++;
      continue;
    }
    const hits = index.byName.get(name);
    if (hits && hits.length === 1) {
      add(artists, hits[0] as number, w);
      coverage.matched++;
    } else if (hits && hits.length > 1) {
      coverage.ambiguous++;
    } else {
      const genre = opts.genreLines === true && typeof a.name === 'string' ? findGenre(index.genres, a.name) : null;
      if (genre !== null) {
        add(genres, genre, w);
        coverage.genres++;
      } else coverage.unmatched++;
    }
  }
  return { artists, genres, coverage };
}

/** Longest parent chain followed; the hierarchy is a spanning tree, so this only guards against a malformed bundle. */
const MAX_DEPTH = 64;

export interface RollupOptions {
  /** Share of a weight passed to each genre further up the chain. 1 would give every ancestor the full weight. Default 0.5. */
  decay?: number;
  /** Lowest intensity a matched artist gets, so a rarely played artist still stands out from the rest of the map. Default 0.5. */
  artistFloor?: number;
}

/**
 * Turns matched artists into one intensity per node, 0 to 1, 0 meaning "not in your library".
 * An artist counts towards its anchor genre in full and towards each ancestor in turn, halved at each step, so the
 * genres you listen to sit brightest and the broad roots above them glow more softly. Genre intensity is the
 * square root of its share of the largest genre, which keeps a long tail of small genres visible.
 */
export function rollupGenres(g: GraphView, m: Pick<MatchResult, 'artists' | 'genres'>, opts: RollupOptions = {}): Float32Array {
  const decay = opts.decay ?? 0.5;
  const floor = opts.artistFloor ?? 0.5;
  const raw = new Float64Array(g.count);
  const climb = (start: number, w: number): void => {
    let node = start;
    let share = 1;
    for (let depth = 0; depth < MAX_DEPTH && node >= 0 && node < g.count; depth++) {
      raw[node] = (raw[node] as number) + w * share;
      node = (g.nodes.parent[node] as number) ?? -1;
      share *= decay;
    }
  };
  let maxArtist = 0;
  for (const [artist, w] of m.artists) {
    if (artist < 0 || artist >= g.count) continue;
    maxArtist = Math.max(maxArtist, w);
    const anchor = g.nodes.anchor[artist] as number;
    if (anchor >= 0) climb(anchor, w);
  }
  for (const [genre, w] of m.genres) if (genre >= 0 && genre < g.count) climb(genre, w);

  const out = new Float32Array(g.count);
  let maxGenre = 0;
  for (let i = 0; i < g.count; i++) if (g.nodes.kind[i] !== KIND_ARTIST) maxGenre = Math.max(maxGenre, raw[i] as number);
  if (maxGenre > 0) {
    for (let i = 0; i < g.count; i++) {
      if (g.nodes.kind[i] === KIND_ARTIST) continue;
      const v = raw[i] as number;
      if (v > 0) out[i] = Math.min(1, Math.max(0.02, Math.sqrt(v / maxGenre)));
    }
  }
  for (const [artist, w] of m.artists) {
    if (artist < 0 || artist >= g.count) continue;
    out[artist] = floor + (1 - floor) * Math.sqrt(w / maxArtist);
  }
  return out;
}
