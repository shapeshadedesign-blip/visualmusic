import type { Manifest } from './types';

/** Where genres began: a place on Earth for each genre that has one. Genres with none are not listed. */
export interface Origins {
  /** Genre node indices, ascending. The other arrays run parallel to it. */
  nodes: number[];
  lat: number[];
  lon: number[];
  /** Index into `places`. */
  place: number[];
  /** Where the place came from: 0 place of formation (Wikidata), 1 country of origin (Wikidata), 2 city from the Wikipedia infobox, 3 city its earliest artists come from. */
  via: number[];
  places: string[];
}

export type OriginsResult = { ok: true; origins: Origins } | { ok: false; reason: string };

const MAX_PLACE_LENGTH = 160;
/** The highest `via` this reader knows; every value from 0 to here is valid, so files that use only 0 and 1 still load. */
const MAX_VIA = 3;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function numbers(v: unknown, n?: number): number[] | null {
  if (!Array.isArray(v) || (n !== undefined && v.length !== n)) return null;
  return v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? (v as number[]) : null;
}

/**
 * Checks origins.json strictly: it is data from the network, so every field is validated before the app uses it, and
 * its fingerprint must match the bundle it was built for (the genres are keyed by node index).
 */
export function parseOrigins(raw: unknown, bundle: Manifest): OriginsResult {
  if (!isRecord(raw)) return { ok: false, reason: 'origins.json is not an object' };
  if (raw.format !== 'music-visual-origins' || raw.formatVersion !== 1) return { ok: false, reason: `unsupported origins format ${String(raw.format)} v${String(raw.formatVersion)}` };
  const b = raw.bundle;
  if (!isRecord(b) || !isRecord(b.sha256) || !isRecord(b.counts)) return { ok: false, reason: 'origins.json has no bundle fingerprint' };
  const entries = Object.entries(b.sha256);
  if (entries.length === 0) return { ok: false, reason: 'origins.json records no bundle checksums' };
  for (const [name, sha] of entries) {
    const file = bundle.files.find((f) => f.name === name);
    if (!file || file.sha256 !== sha) return { ok: false, reason: `${name} does not match the data the origins were built from` };
  }
  const c = b.counts;
  if (c.nodes !== bundle.counts.nodes || c.genres !== bundle.counts.genres || c.artists !== bundle.counts.artists) return { ok: false, reason: 'node counts differ from the bundle' };

  const g = raw.genres;
  if (!isRecord(g) || !Array.isArray(raw.places)) return { ok: false, reason: 'origins.json has no genres or places' };
  const places = raw.places;
  if (places.length > 100000 || !places.every((p) => typeof p === 'string' && p.length <= MAX_PLACE_LENGTH)) return { ok: false, reason: 'origins.json has bad place names' };
  const nodes = numbers(g.nodes);
  if (nodes === null) return { ok: false, reason: 'origins.json has bad node indices' };
  const lat = numbers(g.lat, nodes.length);
  const lon = numbers(g.lon, nodes.length);
  const place = numbers(g.place, nodes.length);
  const via = numbers(g.via, nodes.length);
  if (lat === null || lon === null || place === null || via === null) return { ok: false, reason: 'origins.json has columns of different lengths' };
  let prev = -1;
  for (let k = 0; k < nodes.length; k++) {
    const node = nodes[k] as number;
    if (!Number.isInteger(node) || node <= prev || node >= bundle.counts.genres) return { ok: false, reason: 'origins.json has a node index out of order or out of range' };
    prev = node;
    const la = lat[k] as number;
    const lo = lon[k] as number;
    if (la < -90 || la > 90 || lo < -180 || lo > 180) return { ok: false, reason: 'origins.json has a coordinate out of range' };
    const p = place[k] as number;
    if (!Number.isInteger(p) || p < 0 || p >= places.length) return { ok: false, reason: 'origins.json names a place that does not exist' };
    if (!Number.isInteger(via[k]) || (via[k] as number) < 0 || (via[k] as number) > MAX_VIA) return { ok: false, reason: 'origins.json has a bad source for an origin' };
  }
  return { ok: true, origins: { nodes, lat, lon, place, via, places: places as string[] } };
}

/** Fetches and checks origins.json. Nothing is sent but the request for the file. */
export async function loadOrigins(base: string, bundle: Manifest, fetcher: typeof fetch = fetch): Promise<OriginsResult> {
  try {
    const res = await fetcher(`${base}origins.json`);
    if (!res.ok) return { ok: false, reason: `origins.json: HTTP ${res.status}` };
    return parseOrigins(await res.json(), bundle);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
