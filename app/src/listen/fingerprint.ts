import type { Manifest } from '../data/types';

/** The parts of albums.manifest.json the app reads. */
export interface AlbumsManifest {
  format: string;
  formatVersion: number;
  bundle: {
    key: string;
    counts: { nodes: number; genres: number; artists: number };
    sha256: Record<string, string>;
  };
  nodeOrder: { artistFirstNode: number; artistSlots: number };
  attribution?: string;
}

export type FingerprintCheck = { ok: true } | { ok: false; reason: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Reads the fields the app needs, or says what is wrong with the file. */
export function readAlbumsManifest(raw: unknown): { ok: true; manifest: AlbumsManifest } | { ok: false; reason: string } {
  if (!isRecord(raw)) return { ok: false, reason: 'albums.manifest.json is not an object' };
  if (raw.format !== 'music-visual-albums' || raw.formatVersion !== 1) {
    return { ok: false, reason: `unsupported album data format ${String(raw.format)} v${String(raw.formatVersion)}` };
  }
  const b = raw.bundle;
  const o = raw.nodeOrder;
  if (!isRecord(b) || typeof b.key !== 'string' || !isRecord(b.sha256) || !isRecord(b.counts)) return { ok: false, reason: 'albums.manifest.json has no bundle fingerprint' };
  if (!isRecord(o) || !Number.isInteger(o.artistFirstNode) || !Number.isInteger(o.artistSlots)) return { ok: false, reason: 'albums.manifest.json has no node order' };
  const c = b.counts;
  if (![c.nodes, c.genres, c.artists].every((n) => Number.isInteger(n))) return { ok: false, reason: 'albums.manifest.json has no bundle counts' };
  return { ok: true, manifest: raw as unknown as AlbumsManifest };
}

/**
 * Album lists are keyed by node index, so they only fit the bundle they were built from. Compares the checksums
 * and node counts the albums manifest recorded with those of the bundle in use.
 */
export function checkFingerprint(albums: AlbumsManifest, bundle: Manifest): FingerprintCheck {
  const recorded = Object.entries(albums.bundle.sha256);
  if (recorded.length === 0) return { ok: false, reason: 'the albums manifest records no bundle checksums' };
  for (const [name, sha] of recorded) {
    const file = bundle.files.find((f) => f.name === name);
    if (!file) return { ok: false, reason: `the bundle has no ${name}, which the album data was built from` };
    if (file.sha256 !== sha) return { ok: false, reason: `${name} has changed since the album data was built (checksum differs)` };
  }
  const a = albums.bundle.counts;
  const c = bundle.counts;
  if (a.nodes !== c.nodes || a.genres !== c.genres || a.artists !== c.artists) {
    return { ok: false, reason: `node counts differ (albums ${a.nodes}/${a.genres}/${a.artists}, bundle ${c.nodes}/${c.genres}/${c.artists})` };
  }
  return { ok: true };
}

/** albums.json repeats the bundle key; it must be the one the manifest names. */
export function checkDataKey(albums: AlbumsManifest, dataBundleKey: unknown): FingerprintCheck {
  return dataBundleKey === albums.bundle.key ? { ok: true } : { ok: false, reason: 'albums.json and albums.manifest.json name different bundles' };
}

/**
 * The artist slots decoded from albums.json must be the ones the albums manifest declares, and must sit inside
 * the bundle's nodes: a slot past the last node would be a valid-looking index into nothing.
 */
export function checkNodeOrder(albums: AlbumsManifest, data: { artistFirstNode: number; artistSlots: number }, bundleNodes: number): FingerprintCheck {
  const o = albums.nodeOrder;
  if (data.artistFirstNode !== o.artistFirstNode || data.artistSlots !== o.artistSlots) {
    return { ok: false, reason: `albums.json lists ${data.artistSlots} artists from node ${data.artistFirstNode}, but the albums manifest says ${o.artistSlots} from node ${o.artistFirstNode}` };
  }
  if (data.artistFirstNode + data.artistSlots > bundleNodes) {
    return { ok: false, reason: `the artist lists run to node ${data.artistFirstNode + data.artistSlots - 1}, past the bundle's ${bundleNodes} nodes` };
  }
  return { ok: true };
}
