import { albumsOfArtist, albumsOfGenre, hasArtistSlot, ownerNodes, type AlbumData } from '../../listen/albumData';
import type { Graph } from '../../data/graph';
import { MAX_SELECTION } from '../../data/selection';
import { EdgeType, KIND_ARTIST, KIND_GENRE } from '../../data/types';

/** What the planner reads from the graph, so a test needs only a small one. */
export type PlannerGraph = Pick<Graph, 'count' | 'nodes' | 'edges' | 'adjStart' | 'adjEdges'>;

/** Why an album is in the plan, strongest first. */
export type PlanReason =
  /** By an artist the user selected. */
  | 'selected'
  /** By an artist linked to a selected artist by an influence edge. */
  | 'influence'
  /** A curated "start here" album of a selected genre or one of its descendants. Ranked with `genre`, by notability. */
  | 'start-here'
  /** By an artist who belongs to a selected genre or one of its descendants. */
  | 'genre';

export interface PlanItem {
  /** Index into the album data. */
  album: number;
  /** The artist or genre node the album was found through. */
  via: number;
  reason: PlanReason;
  /** An owner of the album is in the user's library. Always false when no library was given. */
  familiar: boolean;
}

export interface PlanOptions {
  /** Most albums in the plan. Default 10, at most MAX_LIMIT. */
  limit?: number;
  /** Albums taken from any one artist. Default 2. */
  perArtist?: number;
  /** Levels of subgenres below a selected genre to include. Default 2. */
  depth?: number;
  /**
   * Share of the plan that should be new to the user, 0 to 1, used only with a library. Default 0.5.
   * 0 keeps to familiar artists while any are left; 1 leaves them out while anything new is left.
   */
  newShare?: number;
  /** Albums to leave out before anything is counted, for example those with no link on the service the plan is for. */
  usable?: (album: number) => boolean;
  /** Library weight per node (see rollupGenres): an artist with a weight above zero is familiar. */
  library?: ArrayLike<number>;
}

export interface PlanResult {
  items: PlanItem[];
  /** Genres the selection reaches: the selected ones and their subgenres within the depth. */
  genres: number;
  /** Artists that were candidates and had albums. */
  candidates: number;
  /** Candidate artists left out because the album data holds no albums for them. */
  withoutAlbums: number;
  /** Fewer albums were found than the limit asked for. */
  short: boolean;
  /** The selection held more nodes than the planner reads, so the rest were left out. */
  truncated: boolean;
}

export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 500;
/** The planner reads as many selected nodes as a selection can hold. */
export const MAX_SEEDS = MAX_SELECTION;
/** A seed genre reaches at most this many genres, nearest first, so a root such as "popular music" stays bounded. */
const MAX_POOL_PER_SEED = 400;
const PER_GENRE = 2;

const EMPTY: PlanResult = { items: [], genres: 0, candidates: 0, withoutAlbums: 0, short: false, truncated: false };

interface Source {
  kind: 'artist' | 'genre';
  node: number;
  reason: PlanReason;
  /** Selected nodes this source is reached from. More means it sits where several of them overlap. */
  shared: number;
  /** Hops down from the nearest selected genre; 0 for a selected genre itself. */
  distance: number;
  /**
   * How notable the source is, lower first: an artist's node number (nodes are stored most notable first), or for a
   * genre the most notable artist of its albums. The album data has no popularity of its own, and Spotify no longer
   * gives it for albums or tracks, so this is the stand-in for "most popular".
   */
  notability: number;
  albums: number[];
}

/** Start-here albums and genre artists share a tier: what matters there is how notable they are, not how they were found. */
const RANK: Record<PlanReason, number> = { selected: 0, influence: 1, 'start-here': 2, genre: 2 };

function clampInt(v: number | undefined, fallback: number, min: number, max: number): number {
  if (v === undefined || !Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(v)));
}

/** Each edge's other end, for the edges of `node` whose type passes `want`. */
function linked(g: PlannerGraph, node: number, want: (type: number) => boolean): number[] {
  const out: number[] = [];
  for (let k = g.adjStart[node] as number; k < (g.adjStart[node + 1] as number); k++) {
    const e = g.adjEdges[k] as number;
    if (!want(g.edges.type[e] as number)) continue;
    const a = g.edges.pairs[2 * e] as number;
    out.push(a === node ? (g.edges.pairs[2 * e + 1] as number) : a);
  }
  return out;
}

/** Subgenres of `node`: the far end of a subclass or subgenre edge that points down from it. */
function children(g: PlannerGraph, node: number): number[] {
  const out: number[] = [];
  for (let k = g.adjStart[node] as number; k < (g.adjStart[node + 1] as number); k++) {
    const e = g.adjEdges[k] as number;
    const t = g.edges.type[e] as number;
    if (t !== EdgeType.Subclass && t !== EdgeType.Subgenre) continue;
    if ((g.edges.pairs[2 * e] as number) !== node) continue;
    const child = g.edges.pairs[2 * e + 1] as number;
    if (g.nodes.kind[child] === KIND_GENRE) out.push(child);
  }
  return out;
}

/** The seed genre, then its subgenres level by level down to `depth`, at most `MAX_POOL_PER_SEED`. Maps genre to its distance. */
function genrePool(g: PlannerGraph, seed: number, depth: number): Map<number, number> {
  const dist = new Map<number, number>([[seed, 0]]);
  let level = [seed];
  for (let d = 1; d <= depth && level.length > 0 && dist.size < MAX_POOL_PER_SEED; d++) {
    const next: number[] = [];
    for (const node of level) {
      for (const child of children(g, node)) {
        if (dist.has(child) || dist.size >= MAX_POOL_PER_SEED) continue;
        dist.set(child, d);
        next.push(child);
      }
    }
    level = next;
  }
  return dist;
}

function better(a: Source, b: Source): boolean {
  if (RANK[a.reason] !== RANK[b.reason]) return RANK[a.reason] < RANK[b.reason];
  if (a.shared !== b.shared) return a.shared > b.shared;
  // Among what a genre brings, the most notable first, wherever in its subgenres it sits; distance only breaks a tie.
  if (RANK[a.reason] === RANK.genre && a.notability !== b.notability) return a.notability < b.notability;
  if (a.distance !== b.distance) return a.distance < b.distance;
  return a.node < b.node;
}

/**
 * Turns a selection into an ordered list of albums. Pure: the graph, the album data and the (optional) library
 * go in, the plan comes out; tracks are looked up later, from these albums.
 *
 * Selected genres are widened to their subgenres. Candidates come from, strongest first: the selected artists
 * themselves, artists linked to them by influence, curated start-here albums of the genres, and artists who belong
 * to the genres. Within a reason, a candidate reached from more selected nodes ranks higher (where the selection
 * overlaps), then, for what a genre brings (its artists and its start-here albums), notability (nodes are stored most
 * notable first, so this is the closest thing to "most popular" the data has), then a nearer genre. Albums are dealt out in
 * rounds, each source's first album before any source's second, so one prolific artist cannot fill the plan, and an
 * album is listed once however it was found. With a library, the plan is then mixed to the requested share of
 * albums by artists the user does not already have.
 */
export function planPlaylist(g: PlannerGraph, albums: AlbumData, selection: readonly number[], opts: PlanOptions = {}): PlanResult {
  const limit = clampInt(opts.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
  const perArtist = clampInt(opts.perArtist, 2, 1, 20);
  const depth = clampInt(opts.depth, 2, 0, 6);
  const newShare = Math.min(1, Math.max(0, opts.newShare ?? 0.5));

  const valid = [...new Set(selection)].filter((n) => Number.isInteger(n) && n >= 0 && n < g.count);
  const seeds = valid.slice(0, MAX_SEEDS);
  if (seeds.length === 0) return { ...EMPTY };
  const truncated = valid.length > seeds.length;
  const chosen = new Set(seeds);

  // Genres in play (node to nearest distance) and how many selected nodes reach each source.
  const genres = new Map<number, number>();
  const artistReach = new Map<number, { shared: number; distance: number }>();
  const influenceReach = new Map<number, number>();
  const genreReach = new Map<number, { shared: number; distance: number }>();
  const reach = (into: Map<number, { shared: number; distance: number }>, node: number, distance: number): void => {
    const cur = into.get(node);
    if (!cur) into.set(node, { shared: 1, distance });
    else {
      cur.shared++;
      cur.distance = Math.min(cur.distance, distance);
    }
  };

  for (const seed of seeds) {
    const pool = new Map<number, number>();
    if (g.nodes.kind[seed] === KIND_GENRE) {
      for (const [genre, d] of genrePool(g, seed, depth)) pool.set(genre, d);
    } else {
      // An artist brings its own genres (not their subgenres) and those it is linked to by influence.
      for (const genre of linked(g, seed, (t) => t === EdgeType.ArtistGenre)) if (g.nodes.kind[genre] === KIND_GENRE) pool.set(genre, 1);
      for (const other of new Set(linked(g, seed, (t) => t === EdgeType.ArtistInfluence))) {
        if (g.nodes.kind[other] === KIND_ARTIST && !chosen.has(other)) influenceReach.set(other, (influenceReach.get(other) ?? 0) + 1);
      }
    }
    const members = new Set<number>();
    for (const [genre, d] of pool) {
      genres.set(genre, Math.min(genres.get(genre) ?? Infinity, d));
      reach(genreReach, genre, d);
      for (const artist of linked(g, genre, (t) => t === EdgeType.ArtistGenre)) {
        if (g.nodes.kind[artist] !== KIND_ARTIST || chosen.has(artist)) continue;
        const cur = artistReach.get(artist);
        // Count a seed once per artist, however many of its genres the artist is in.
        if (!members.has(artist)) {
          members.add(artist);
          reach(artistReach, artist, d);
        } else if (cur && d < cur.distance) cur.distance = d;
      }
    }
  }

  const sources: Source[] = [];
  let withoutAlbums = 0;
  const usable = opts.usable ?? (() => true);
  const addArtist = (node: number, reason: PlanReason, shared: number, distance: number): void => {
    const list = hasArtistSlot(albums, node) ? albumsOfArtist(albums, node).filter(usable) : [];
    if (list.length === 0) {
      if (reason !== 'selected') withoutAlbums++;
      return;
    }
    sources.push({ kind: 'artist', node, reason, shared, distance, notability: node, albums: list.slice(0, perArtist) });
  };

  for (const seed of seeds) if (g.nodes.kind[seed] === KIND_ARTIST) addArtist(seed, 'selected', 1, 0);
  const influenced = new Set<number>();
  for (const [artist, shared] of influenceReach) {
    influenced.add(artist);
    addArtist(artist, 'influence', shared, 0);
  }
  for (const [artist, r] of artistReach) if (!influenced.has(artist)) addArtist(artist, 'genre', r.shared, r.distance);
  for (const [genre, r] of genreReach) {
    const list = albumsOfGenre(albums, genre).filter(usable);
    if (list.length === 0) continue;
    const picked = list.slice(0, PER_GENRE);
    const owners = picked.flatMap((album) => ownerNodes(albums, album));
    sources.push({ kind: 'genre', node: genre, reason: 'start-here', shared: r.shared, distance: r.distance, notability: owners.length > 0 ? Math.min(...owners) : Infinity, albums: picked });
  }
  sources.sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));

  // Deal albums out in rounds so no source dominates, listing each album once.
  const seen = new Set<number>();
  const ordered: PlanItem[] = [];
  const rounds = Math.max(perArtist, PER_GENRE);
  for (let round = 0; round < rounds; round++) {
    for (const s of sources) {
      const album = s.albums[round];
      if (album === undefined || seen.has(album)) continue;
      seen.add(album);
      ordered.push({ album, via: s.node, reason: s.reason, familiar: false });
    }
  }
  const library = opts.library;
  if (library) {
    for (const item of ordered) item.familiar = ownerNodes(albums, item.album).some((n) => ((library[n] as number | undefined) ?? 0) > 0);
  }

  const items = library ? mix(ordered, limit, newShare) : ordered.slice(0, limit);
  return {
    items,
    genres: genres.size,
    candidates: sources.filter((s) => s.kind === 'artist').length,
    withoutAlbums,
    short: items.length < limit,
    truncated,
  };
}

/** Picks `limit` items in plan order, steering towards `newShare` of them being unfamiliar; whichever kind runs out, the other fills in. */
function mix(ordered: readonly PlanItem[], limit: number, newShare: number): PlanItem[] {
  const fresh = ordered.filter((i) => !i.familiar);
  const known = ordered.filter((i) => i.familiar);
  const out: PlanItem[] = [];
  let f = 0;
  let k = 0;
  while (out.length < limit && (f < fresh.length || k < known.length)) {
    // Take a new one whenever new ones are behind their share of what has been picked so far.
    const wantNew = f < Math.ceil((out.length + 1) * newShare - 1e-9) || k >= known.length;
    if (wantNew && f < fresh.length) out.push(fresh[f++] as PlanItem);
    else if (k < known.length) out.push(known[k++] as PlanItem);
    else out.push(fresh[f++] as PlanItem);
  }
  return out;
}
