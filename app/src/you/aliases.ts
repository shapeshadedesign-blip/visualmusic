import type { Manifest, OptionalFileMeta } from '../data/types';
import { withAliases, type MatcherData } from './matcher';

/** Alternative artist names (aliases.json): normalised name to artist node. Fetched only when an import starts. */
export interface AliasTable {
  keys: string[];
  nodes: Int32Array;
}

export type AliasLoad = { status: 'ready'; table: AliasTable } | { status: 'skipped'; reason: string };

export const ALIASES_FILE = 'aliases.json';
const BUNDLE_FILES = ['nodes.bin', 'edges.bin', 'labels.json'];

type Check = { ok: true } | { ok: false; reason: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const hex = (bytes: ArrayBuffer): string => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Lower-case hex SHA-256; rejects when the browser has no Web Crypto (an insecure page). */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('this page has no Web Crypto to check the file with');
  return hex(await subtle.digest('SHA-256', bytes));
}

/** The short key the bundle is known by: a hash over the checksums of its three main files, as the pipeline writes it. */
export async function bundleFingerprintKey(manifest: Manifest): Promise<string | null> {
  const lines: string[] = [];
  for (const name of BUNDLE_FILES) {
    const f = manifest.files.find((x) => x.name === name);
    if (!f) return null;
    lines.push(`${name}:${f.sha256}`);
  }
  return (await sha256Hex(new TextEncoder().encode(lines.join('\n')).buffer as ArrayBuffer)).slice(0, 16);
}

/**
 * The manifest's record of aliases.json must name this bundle: same checksums for the three main files, and the short key
 * those checksums give. A table built for another bundle holds node indices that point at the wrong artists.
 */
export async function checkOptionalFingerprint(meta: OptionalFileMeta, manifest: Manifest): Promise<Check> {
  const recorded = meta.bundle?.sha256;
  if (!isRecord(recorded)) return { ok: false, reason: `${meta.name} records no bundle checksums` };
  for (const name of BUNDLE_FILES) {
    const f = manifest.files.find((x) => x.name === name);
    if (!f) return { ok: false, reason: `the bundle has no ${name}` };
    if (recorded[name] !== f.sha256) return { ok: false, reason: `${name} has changed since ${meta.name} was built (checksum differs)` };
  }
  if ((await bundleFingerprintKey(manifest)) !== meta.bundle.key) return { ok: false, reason: `${meta.name} names a different bundle key` };
  return { ok: true };
}

/** Checks the parsed file against the manifest entry and the bundle, and returns the table. Cheap structural checks only. */
export function readAliasDocument(raw: unknown, meta: OptionalFileMeta, manifest: Manifest): { ok: true; table: AliasTable } | { ok: false; reason: string } {
  if (!isRecord(raw) || raw.format !== 'music-visual-aliases' || raw.formatVersion !== 1) return { ok: false, reason: 'unsupported alias file format' };
  const b = raw.bundle;
  if (!isRecord(b) || b.key !== meta.bundle.key) return { ok: false, reason: 'the alias file and the manifest name different bundles' };
  const { keys, nodes, count } = raw;
  if (!Array.isArray(keys) || !Array.isArray(nodes) || keys.length !== nodes.length || keys.length !== count || count !== meta.rows) {
    return { ok: false, reason: 'the alias file has no matching keys and nodes' };
  }
  const first = manifest.counts.genres;
  const end = manifest.counts.nodes;
  const out = new Int32Array(nodes.length);
  for (let i = 0; i < keys.length; i++) {
    const n = nodes[i];
    if (typeof keys[i] !== 'string' || !Number.isInteger(n) || (n as number) < first || (n as number) >= end) return { ok: false, reason: 'the alias file names a node outside the artists' };
    out[i] = n as number;
  }
  return { ok: true, table: { keys: keys as string[], nodes: out } };
}

/**
 * Fetches aliases.json from the same site, checks its size, SHA-256 and bundle fingerprint against manifest.optionalFiles,
 * and returns the table. Any problem gives `skipped` with a plain reason, and the import goes on with primary names only.
 */
export async function loadAliases(base: string, manifest: Manifest, fetcher: typeof fetch = fetch): Promise<AliasLoad> {
  try {
    const meta = manifest.optionalFiles?.find((f) => f.name === ALIASES_FILE);
    if (!meta) return { status: 'skipped', reason: 'this bundle has no alternative-names file' };
    const fp = await checkOptionalFingerprint(meta, manifest);
    if (!fp.ok) return { status: 'skipped', reason: fp.reason };
    const url = `${base}${ALIASES_FILE}`;
    if (typeof location !== 'undefined' && new URL(url, location.href).origin !== location.origin) return { status: 'skipped', reason: 'the alias file is not on this site' };
    const res = await fetcher(url);
    if (!res.ok) return { status: 'skipped', reason: `${ALIASES_FILE}: HTTP ${res.status}` };
    const buf = await res.arrayBuffer();
    if (buf.byteLength !== meta.bytes) return { status: 'skipped', reason: `${ALIASES_FILE} has ${buf.byteLength} bytes, the manifest says ${meta.bytes}` };
    if ((await sha256Hex(buf)) !== meta.sha256) return { status: 'skipped', reason: `${ALIASES_FILE} does not match its checksum` };
    const read = readAliasDocument(JSON.parse(new TextDecoder().decode(buf)), meta, manifest);
    return read.ok ? { status: 'ready', table: read.table } : { status: 'skipped', reason: read.reason };
  } catch (err) {
    return { status: 'skipped', reason: err instanceof Error ? err.message : String(err) };
  }
}

/** The matcher to import with: the primary names, plus the aliases when they loaded. `skipped` holds the reason when they did not. */
export function applyAliases(primary: MatcherData, loaded: AliasLoad): { matcher: MatcherData; skipped: string | null } {
  return loaded.status === 'ready' ? { matcher: withAliases(primary, loaded.table), skipped: null } : { matcher: primary, skipped: loaded.reason };
}
