import { describe, expect, it, vi } from 'vitest';
import type { Manifest, OptionalFileMeta } from '../data/types';
import { TEST_MANIFEST } from '../testing/fixtures';
import { applyAliases, bundleFingerprintKey, loadAliases, sha256Hex } from './aliases';
import { ArtistMatcher, buildMatcherData, bundleKeyOf, withAliases } from './matcher';
import { normaliseName } from './normalize';
import { runImport } from './pipeline';
import { file, matcherOf } from './testkit';
import cases from '../../../spike/tests/fixtures/normalize_cases.json';
import liveAliases from '../../public/data/aliases.json?raw';
import liveLabels from '../../public/data/labels.json?raw';
import liveManifest from '../../public/data/manifest.json?raw';

// The fixture is written by the pipeline's tests from this very normaliser (app/scripts/normalize-crosscheck.mjs); the
// Python port asserts the same file, so a change on either side fails there or here.
describe('normaliseName against the shared fixture', () => {
  it('gives the expected key for every one of the cases', () => {
    expect(cases.length).toBe(107);
    const wrong = (cases as [string, string][]).filter(([raw, key]) => normaliseName(raw) !== key).map(([raw]) => raw);
    expect(wrong).toEqual([]);
  });
});

const enc = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer as ArrayBuffer;

interface Fixture {
  manifest: Manifest;
  bytes: string;
  doc: Record<string, unknown>;
}

/** A bundle of 3 genres and 4 artists with an aliases.json built for it, as the pipeline records it. */
async function fixture(over: { doc?: Record<string, unknown>; mutate?: (doc: Record<string, unknown>) => void } = {}): Promise<Fixture> {
  const sums = { 'nodes.bin': 'n'.repeat(64), 'edges.bin': 'e'.repeat(64), 'labels.json': 'l'.repeat(64) };
  const base: Manifest = {
    ...TEST_MANIFEST,
    counts: { nodes: 7, genres: 3, artists: 4, edges: 5 },
    files: Object.entries(sums).map(([name, sha256]) => ({ name, bytes: 1, sha256, rows: 7 })),
  };
  const key = (await bundleFingerprintKey(base)) as string;
  const doc: Record<string, unknown> = {
    format: 'music-visual-aliases',
    formatVersion: 1,
    bundle: { key, sha256: sums },
    count: 2,
    keys: ['2pac', 'pink'],
    nodes: [3, 4],
    ...over.doc,
  };
  over.mutate?.(doc);
  const bytes = JSON.stringify(doc);
  const meta: OptionalFileMeta = { name: 'aliases.json', bytes: new TextEncoder().encode(bytes).length, gzipBytes: 1, sha256: await sha256Hex(enc(bytes)), rows: 2, bundle: { key, sha256: sums }, description: '' };
  return { manifest: { ...base, optionalFiles: [meta] }, bytes, doc };
}

const serve = (body: string, status = 200) => vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe('loading the alias file', () => {
  it('returns the table when size, checksum and fingerprint agree with the manifest', async () => {
    const f = await fixture();
    const fetcher = serve(f.bytes);
    const r = await loadAliases('/data/', f.manifest, fetcher);
    expect(r.status).toBe('ready');
    if (r.status === 'ready') {
      expect(r.table.keys).toEqual(['2pac', 'pink']);
      expect([...r.table.nodes]).toEqual([3, 4]);
    }
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('/data/aliases.json');
  });

  it('skips a tampered file of the same length because its checksum differs', async () => {
    const f = await fixture();
    const tampered = f.bytes.replace('"nodes":[3,4]', '"nodes":[4,3]');
    expect(tampered.length).toBe(f.bytes.length);
    const r = await loadAliases('/data/', f.manifest, serve(tampered));
    expect(r).toEqual({ status: 'skipped', reason: expect.stringContaining('checksum') });
  });

  it('skips a file whose size is not the one in the manifest', async () => {
    const f = await fixture();
    const r = await loadAliases('/data/', f.manifest, serve(`${f.bytes} `));
    expect(r).toEqual({ status: 'skipped', reason: expect.stringContaining('bytes') });
  });

  it('skips when the bundle changed after the alias file was built (stale fingerprint), without fetching it', async () => {
    const f = await fixture();
    const files = f.manifest.files.map((x) => (x.name === 'labels.json' ? { ...x, sha256: 'x'.repeat(64) } : x));
    const fetcher = serve(f.bytes);
    const r = await loadAliases('/data/', { ...f.manifest, files }, fetcher);
    expect(r).toEqual({ status: 'skipped', reason: expect.stringContaining('labels.json has changed') });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('skips when the manifest records a key that the checksums do not give', async () => {
    const f = await fixture();
    const meta = { ...(f.manifest.optionalFiles?.[0] as OptionalFileMeta), bundle: { ...(f.manifest.optionalFiles?.[0] as OptionalFileMeta).bundle, key: '0000000000000000' } };
    const r = await loadAliases('/data/', { ...f.manifest, optionalFiles: [meta] }, serve(f.bytes));
    expect(r).toEqual({ status: 'skipped', reason: expect.stringContaining('different bundle key') });
  });

  it('skips a file that names another bundle than the manifest does', async () => {
    const f = await fixture({ mutate: (d) => ((d.bundle as { key: string }).key = 'ffffffffffffffff') });
    const r = await loadAliases('/data/', f.manifest, serve(f.bytes));
    expect(r).toEqual({ status: 'skipped', reason: expect.stringContaining('different bundles') });
  });

  it.each([
    ['a node that is a genre', { nodes: [1, 4] }],
    ['a node past the last one', { nodes: [3, 7] }],
    ['keys and nodes of different lengths', { keys: ['2pac'], count: 2 }],
  ])('skips a file with %s', async (_n, doc) => {
    const f = await fixture({ doc });
    const r = await loadAliases('/data/', f.manifest, serve(f.bytes));
    expect(r.status).toBe('skipped');
  });

  it('skips on an HTTP error, a network error and a missing entry in the manifest', async () => {
    const f = await fixture();
    expect(await loadAliases('/data/', f.manifest, serve('', 404))).toEqual({ status: 'skipped', reason: 'aliases.json: HTTP 404' });
    const down = vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
    expect(await loadAliases('/data/', f.manifest, down)).toEqual({ status: 'skipped', reason: 'Failed to fetch' });
    const none = vi.fn() as unknown as typeof fetch;
    const { optionalFiles: _o, ...bare } = f.manifest;
    expect((await loadAliases('/data/', bare, none)).status).toBe('skipped');
    expect(none).not.toHaveBeenCalled();
  });
});

describe('matching with alternative names', () => {
  const primary = () => matcherOf(['Tupac Shakur', 'P!nk', 'Pink', 'Art Blakey']);
  const table = { keys: ['2pac', 'pink', 'art blakey and the jazz messengers'], nodes: Int32Array.of(0, 0, 3) };

  it('matches a primary name first and flags an alias match', () => {
    const m = new ArtistMatcher(withAliases(primary(), table));
    expect(m.match('Tupac Shakur')).toEqual({ node: 0, ambiguous: false });
    expect(m.match('2Pac')).toEqual({ node: 0, ambiguous: false, viaAlias: true });
    expect(m.match('Art Blakey & The Jazz Messengers')).toMatchObject({ node: 3, viaAlias: true });
    expect(m.match('Nobody Known')).toBeNull();
  });

  it('never lets an alias override a primary name, and leaves it out of the table sent to the worker', () => {
    const data = withAliases(primary(), table);
    expect(data.aliasKeys).toEqual(['2pac', 'art blakey and the jazz messengers']);
    expect(new ArtistMatcher(data).match('Pink')).toEqual({ node: 2, ambiguous: false });
    // Even a table that was not filtered cannot win over the primary name.
    const raw = new ArtistMatcher({ ...primary(), aliasKeys: ['pink'], aliasNodes: Int32Array.of(0) });
    expect(raw.match('Pink')).toEqual({ node: 2, ambiguous: false });
  });

  it('counts plays and artists matched through alternative names in the summary', async () => {
    const { matcher } = applyAliases(primary(), { status: 'ready', table });
    const a = (await runImport([file('list.txt', '2Pac\n2Pac\nTupac Shakur\nArt Blakey\nUnknown Band')], matcher)).aggregate;
    expect(a.summary).toMatchObject({ playsMatched: 4, playsUnmatched: 1, playsViaAlias: 2, artistsViaAlias: 1, artistsMatched: 2 });
    expect(a.artists.find((x) => x.node === 0)?.plays).toBe(3);
  });

  it('falls back to primary names only when the aliases did not load, and still imports', async () => {
    const { matcher, skipped } = applyAliases(primary(), { status: 'skipped', reason: 'aliases.json: HTTP 404' });
    expect(skipped).toBe('aliases.json: HTTP 404');
    expect(matcher.aliasKeys).toBeUndefined();
    const a = (await runImport([file('list.txt', '2Pac\nTupac Shakur')], matcher)).aggregate;
    expect(a.summary).toMatchObject({ playsMatched: 1, playsUnmatched: 1, playsViaAlias: 0, artistsViaAlias: 0 });
  });
});

describe('stored totals from an earlier bundle', () => {
  it('are rejected: the key of the bundle before the artist coverage work differs from the key of the one now shipped', () => {
    const before = { ...TEST_MANIFEST, counts: { nodes: 33358, genres: 6649, artists: 26709, edges: 74522 }, files: [
      { name: 'nodes.bin', bytes: 0, sha256: '375989262d2909aae8ebe9a70a18fd92182a9dd83693a13d751564af44a6ce94', rows: 0 },
      { name: 'edges.bin', bytes: 0, sha256: '3e7b15a5363ecf2a925959fe8dbf40f9e6efc0f257f741143a4895e636277804', rows: 0 },
      { name: 'labels.json', bytes: 0, sha256: 'b4d0749d3659f80efaf3e1ab2c8a27f47faa52f63962cd0a4255cd98d4a9810c', rows: 0 },
    ] };
    expect(bundleKeyOf(before)).not.toBe(bundleKeyOf(JSON.parse(liveManifest) as Manifest));
  });
});

describe('the shipped alias file', () => {
  const manifest = JSON.parse(liveManifest) as Manifest;
  const meta = manifest.optionalFiles?.find((f) => f.name === 'aliases.json') as OptionalFileMeta;

  it('has the size and checksum the manifest records, and the fingerprint of this bundle', async () => {
    expect(meta).toBeDefined();
    expect(new TextEncoder().encode(liveAliases).length).toBe(meta.bytes);
    expect(await sha256Hex(enc(liveAliases))).toBe(meta.sha256);
    const r = await loadAliases('/data/', manifest, serve(liveAliases));
    expect(r.status).toBe('ready');
  });

  it('holds no alias that equals the normalised name of an artist on the map, and only artist nodes', () => {
    const labels = (JSON.parse(liveLabels) as { labels: string[] }).labels;
    const primary = new Set<string>();
    for (let i = manifest.counts.genres; i < labels.length; i++) primary.add(normaliseName(labels[i] as string));
    const doc = JSON.parse(liveAliases) as { keys: string[]; nodes: number[] };
    expect(doc.keys.filter((k) => primary.has(k))).toEqual([]);
    expect(doc.nodes.every((n) => n >= manifest.counts.genres && n < manifest.counts.nodes)).toBe(true);
    const sorted = [...doc.keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(new Set(doc.keys).size).toBe(doc.keys.length);
    expect(sorted.length).toBe(meta.rows);
  });

  it('builds a matcher in which the alias-only names from the coverage check resolve to the artist on the map', () => {
    const labels = (JSON.parse(liveLabels) as { labels: string[] }).labels;
    const n = manifest.counts.nodes;
    const kind = new Uint8Array(n).fill(1).fill(0, 0, manifest.counts.genres);
    const data = withAliases(buildMatcherData({ manifest, nodes: { kind, degree: new Uint16Array(n) } }, labels), JSON.parse(liveAliases) as { keys: string[]; nodes: number[] });
    const m = new ArtistMatcher(data);
    expect(labels[m.match('2Pac')?.node ?? 0]).toBe('Tupac Shakur');
    expect(labels[m.match('Jorge Ben Jor')?.node ?? 0]).toBe('Jorge Ben');
    expect(m.match('Radiohead')?.viaAlias).toBeUndefined();
  });
});
