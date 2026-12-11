import type { LinkableAlbum } from './platforms';

/** Decoded albums.json (format in public/data/README.md, "Albums"). Album indices are positions in the column arrays. */
export interface AlbumData {
  count: number;
  mbid: string[];
  title: string[];
  year: (number | null)[];
  upc: (string | null)[];
  spotify: (string | null)[];
  apple: (number | null)[];
  tidal: (number | null)[];
  youtube: (string | null)[];
  /** Artist slot s is bundle node artistFirstNode + s; its albums are artistAlbums[artistStart[s] .. artistStart[s + 1]). */
  artistFirstNode: number;
  artistStart: Int32Array;
  artistAlbums: Int32Array;
  /** Genre node genreNodes[k] (ascending) has start-here albums genreAlbums[genreStart[k] .. genreStart[k + 1]). */
  genreNodes: Int32Array;
  genreStart: Int32Array;
  genreAlbums: Int32Array;
  /** Reverse of the artist lists: the artist slots that list album a are owners[ownerStart[a] .. ownerStart[a + 1]). */
  ownerStart: Int32Array;
  owners: Int32Array;
}

export interface AlbumRecord extends LinkableAlbum {
  index: number;
  mbid: string;
  year: number | null;
}

export class AlbumFormatError extends Error {}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function column<T>(cols: Record<string, unknown>, name: string, accept: (v: unknown) => v is T): T[] {
  const col = cols[name];
  if (!Array.isArray(col)) throw new AlbumFormatError(`column ${name} is missing`);
  for (const v of col) if (!accept(v)) throw new AlbumFormatError(`column ${name} has an unexpected value`);
  return col as T[];
}

const isString = (v: unknown): v is string => typeof v === 'string';
const isStringOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const isIntOrNull = (v: unknown): v is number | null => v === null || Number.isInteger(v);

const INT32_MAX = 2 ** 31 - 1;

/** Copies a JSON array of non-negative integers into an Int32Array, refusing anything Int32Array.from would silently turn into 0 or wrap. */
function indices(name: string, values: unknown[]): Int32Array {
  const out = new Int32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > INT32_MAX) throw new AlbumFormatError(`${name} has a value that is not a valid index`);
    out[i] = v;
  }
  return out;
}

/** A start-offset array and its flat index list, checked: offsets rise from 0 to the list length and every index is below `limit`. */
function offsets(name: string, start: unknown, list: unknown, rows: number, limit: number): { start: Int32Array; list: Int32Array } {
  if (!Array.isArray(start) || !Array.isArray(list)) throw new AlbumFormatError(`${name} offsets are missing`);
  if (start.length !== rows + 1) throw new AlbumFormatError(`${name} has ${start.length} offsets for ${rows} rows`);
  const s = indices(`${name} offsets`, start);
  const l = indices(`${name} list`, list);
  if (s[0] !== 0 || s[rows] !== l.length) throw new AlbumFormatError(`${name} offsets do not span the list`);
  for (let i = 0; i < rows; i++) if ((s[i + 1] as number) < (s[i] as number)) throw new AlbumFormatError(`${name} offsets fall`);
  for (const a of l) if (a >= limit) throw new AlbumFormatError(`${name} refers to album ${a}, which does not exist`);
  return { start: s, list: l };
}

/** Validates albums.json and builds the lookup structures. Throws AlbumFormatError with a plain reason. */
export function decodeAlbums(raw: unknown): AlbumData {
  if (!isRecord(raw)) throw new AlbumFormatError('albums.json is not an object');
  if (raw.format !== 'music-visual-albums' || raw.formatVersion !== 1) {
    throw new AlbumFormatError(`unsupported album data format ${String(raw.format)} v${String(raw.formatVersion)}`);
  }
  const cols = raw.albums;
  if (!isRecord(cols)) throw new AlbumFormatError('the album table is missing');
  const mbid = column(cols, 'mbid', isString);
  const title = column(cols, 'title', isString);
  const year = column(cols, 'year', isIntOrNull);
  const upc = column(cols, 'upc', isStringOrNull);
  const spotify = column(cols, 'spotify', isStringOrNull);
  const apple = column(cols, 'apple', isIntOrNull);
  const tidal = column(cols, 'tidal', isIntOrNull);
  const youtube = column(cols, 'youtube', isStringOrNull);
  const count = mbid.length;
  for (const c of [title, year, upc, spotify, apple, tidal, youtube]) {
    if (c.length !== count) throw new AlbumFormatError('album columns differ in length');
  }

  const a = raw.artists;
  const g = raw.genres;
  if (!isRecord(a) || !isRecord(g)) throw new AlbumFormatError('artist or genre lists are missing');
  if (typeof a.firstNode !== 'number' || !Number.isInteger(a.firstNode) || a.firstNode < 0 || a.firstNode > INT32_MAX) throw new AlbumFormatError('artists.firstNode is missing');
  const startA = a.start;
  const artists = offsets('artists', startA, a.albums, Array.isArray(startA) ? startA.length - 1 : 0, count);
  const genreNodes = g.nodes;
  if (!Array.isArray(genreNodes)) throw new AlbumFormatError('genres.nodes is missing');
  const genres = offsets('genres', g.start, g.albums, genreNodes.length, count);
  const nodes = indices('genres.nodes', genreNodes);
  for (let k = 1; k < nodes.length; k++) if ((nodes[k] as number) <= (nodes[k - 1] as number)) throw new AlbumFormatError('genres.nodes is not ascending');

  // The file has no album-to-artist reference, so derive it from the artist lists.
  const slots = artists.start.length - 1;
  const ownerStart = new Int32Array(count + 1);
  for (const x of artists.list) ownerStart[x + 1]!++;
  for (let i = 0; i < count; i++) ownerStart[i + 1]! += ownerStart[i] as number;
  const fill = ownerStart.slice(0, count);
  const owners = new Int32Array(artists.list.length);
  for (let s = 0; s < slots; s++) {
    for (let k = artists.start[s] as number; k < (artists.start[s + 1] as number); k++) {
      const album = artists.list[k] as number;
      owners[fill[album]!++] = s;
    }
  }

  return {
    count, mbid, title, year, upc, spotify, apple, tidal, youtube,
    artistFirstNode: a.firstNode as number,
    artistStart: artists.start,
    artistAlbums: artists.list,
    genreNodes: nodes,
    genreStart: genres.start,
    genreAlbums: genres.list,
    ownerStart,
    owners,
  };
}

export function albumRecord(d: AlbumData, i: number): AlbumRecord {
  return {
    index: i,
    mbid: d.mbid[i] as string,
    title: d.title[i] as string,
    year: d.year[i] as number | null,
    upc: d.upc[i] as string | null,
    spotify: d.spotify[i] as string | null,
    apple: d.apple[i] as number | null,
    tidal: d.tidal[i] as number | null,
    youtube: d.youtube[i] as string | null,
  };
}

/** Number of artist slots: artists beyond them have no album list in this data. */
export function artistSlots(d: AlbumData): number {
  return d.artistStart.length - 1;
}

/** Oldest first; undated last; ties by title, then index, so the order is stable. */
export function sortOldestFirst(d: AlbumData, ids: readonly number[]): number[] {
  return [...ids].sort((x, y) => {
    const yx = d.year[x] ?? Infinity;
    const yy = d.year[y] ?? Infinity;
    if (yx !== yy) return yx < yy ? -1 : 1;
    const t = (d.title[x] as string).localeCompare(d.title[y] as string, 'en');
    return t !== 0 ? t : x - y;
  });
}

/** Album indices for an artist node, oldest first. Empty for a node outside the artist slots. */
export function albumsOfArtist(d: AlbumData, node: number): number[] {
  const s = node - d.artistFirstNode;
  if (s < 0 || s >= artistSlots(d)) return [];
  return sortOldestFirst(d, Array.from(d.artistAlbums.subarray(d.artistStart[s] as number, d.artistStart[s + 1] as number)));
}

/** "Start here" album indices for a genre node, early to late. Empty when the genre has none. */
export function albumsOfGenre(d: AlbumData, node: number): number[] {
  let lo = 0;
  let hi = d.genreNodes.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = d.genreNodes[mid] as number;
    if (v === node) return sortOldestFirst(d, Array.from(d.genreAlbums.subarray(d.genreStart[mid] as number, d.genreStart[mid + 1] as number)));
    if (v < node) lo = mid + 1;
    else hi = mid - 1;
  }
  return [];
}

/** Bundle node indices of the artists whose lists include this album, ascending. */
export function ownerNodes(d: AlbumData, album: number): number[] {
  const out: number[] = [];
  for (let k = d.ownerStart[album] as number; k < (d.ownerStart[album + 1] as number); k++) out.push(d.artistFirstNode + (d.owners[k] as number));
  return out;
}

/** Whether an artist node is one of those the album data covers. */
export function hasArtistSlot(d: AlbumData, node: number): boolean {
  const s = node - d.artistFirstNode;
  return s >= 0 && s < artistSlots(d);
}
