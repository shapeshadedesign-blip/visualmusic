import { describe, expect, it } from 'vitest';
import { TEST_MANIFEST } from '../testing/fixtures';
import type { Manifest } from '../data/types';
import small from './fixtures/albums-small.json';
import smallManifest from './fixtures/albums-small.manifest.json';
import { checkDataKey, checkFingerprint, checkNodeOrder, readAlbumsManifest, type AlbumsManifest } from './fingerprint';
import { decodeAlbums } from './albumData';
import { loadAlbums } from './loadAlbums';

const bundle = (over: Partial<Manifest> = {}): Manifest => ({
  ...TEST_MANIFEST,
  counts: { nodes: 13, genres: 10, artists: 3, edges: 5 },
  files: [
    { name: 'nodes.bin', bytes: 1, sha256: 'aaa', rows: 13 },
    { name: 'edges.bin', bytes: 1, sha256: 'bbb', rows: 5 },
    { name: 'labels.json', bytes: 1, sha256: 'ccc', rows: 13 },
  ],
  ...over,
});

const albumsManifest = (): AlbumsManifest => {
  const r = readAlbumsManifest(structuredClone(smallManifest));
  if (!r.ok) throw new Error(r.reason);
  return r.manifest;
};

describe('checkFingerprint', () => {
  it('accepts album data built for this bundle', () => {
    expect(checkFingerprint(albumsManifest(), bundle())).toEqual({ ok: true });
  });

  it('refuses when a bundle file has a different checksum, and names the file', () => {
    const b = bundle();
    (b.files[1] as { sha256: string }).sha256 = 'changed';
    const r = checkFingerprint(albumsManifest(), b);
    expect(r.ok).toBe(false);
    expect(r).toMatchObject({ reason: expect.stringContaining('edges.bin') });
  });

  it('refuses when the bundle lacks a file the album data was built from', () => {
    const r = checkFingerprint(albumsManifest(), bundle({ files: bundle().files.slice(0, 2) }));
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('labels.json') });
  });

  it('refuses when the node counts differ even if checksums agree', () => {
    const r = checkFingerprint(albumsManifest(), bundle({ counts: { nodes: 14, genres: 10, artists: 4, edges: 5 } }));
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('counts') });
  });

  it('refuses a manifest that records no checksums', () => {
    const m = albumsManifest();
    m.bundle.sha256 = {};
    expect(checkFingerprint(m, bundle()).ok).toBe(false);
  });
});

describe('readAlbumsManifest and checkDataKey', () => {
  it('rejects an unsupported format or a missing fingerprint', () => {
    expect(readAlbumsManifest({ ...smallManifest, formatVersion: 2 }).ok).toBe(false);
    expect(readAlbumsManifest({ ...smallManifest, bundle: undefined }).ok).toBe(false);
    expect(readAlbumsManifest('x').ok).toBe(false);
  });

  it('compares the key repeated in albums.json with the manifest', () => {
    expect(checkDataKey(albumsManifest(), small.bundleKey)).toEqual({ ok: true });
    expect(checkDataKey(albumsManifest(), 'other').ok).toBe(false);
    expect(checkDataKey(albumsManifest(), undefined).ok).toBe(false);
  });
});

describe('checkNodeOrder', () => {
  it('accepts artist slots that match the manifest and fit inside the bundle', () => {
    expect(checkNodeOrder(albumsManifest(), { artistFirstNode: 10, artistSlots: 3 }, 13)).toEqual({ ok: true });
  });

  it('refuses a first node or slot count that differs from the manifest', () => {
    expect(checkNodeOrder(albumsManifest(), { artistFirstNode: 9, artistSlots: 3 }, 13).ok).toBe(false);
    expect(checkNodeOrder(albumsManifest(), { artistFirstNode: 10, artistSlots: 2 }, 13).ok).toBe(false);
  });

  it('refuses artist slots that run past the last node of the bundle', () => {
    const m = albumsManifest();
    expect(checkNodeOrder(m, { artistFirstNode: 10, artistSlots: 3 }, 12)).toMatchObject({ ok: false, reason: expect.stringContaining('past') });
  });
});

describe('loadAlbums', () => {
  const jsonResponse = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });
  function fakeFetch(files: Record<string, unknown>, log: string[]): typeof fetch {
    return (async (url: string) => {
      log.push(url);
      const f = Object.entries(files).find(([name]) => url.endsWith(name));
      return f ? jsonResponse(f[1]) : new Response('', { status: 404 });
    }) as unknown as typeof fetch;
  }

  it('loads and decodes when the fingerprint matches', async () => {
    const log: string[] = [];
    const res = await loadAlbums('/data/', bundle(), fakeFetch({ 'albums.manifest.json': smallManifest, 'albums.json': small }, log));
    expect(res.status).toBe('ready');
    expect(res.status === 'ready' && res.data.count).toBe(decodeAlbums(small).count);
    expect(log).toEqual(['/data/albums/albums.manifest.json', '/data/albums/albums.json']);
  });

  it('on a fingerprint mismatch reports it and never fetches the large albums file', async () => {
    const log: string[] = [];
    const stale = bundle({ files: bundle().files.map((f) => ({ ...f, sha256: 'new' })) });
    const res = await loadAlbums('/data/', stale, fakeFetch({ 'albums.manifest.json': smallManifest, 'albums.json': small }, log));
    expect(res).toMatchObject({ status: 'mismatch', reason: expect.stringContaining('checksum') });
    expect(log).toEqual(['/data/albums/albums.manifest.json']);
  });

  it('reports a mismatch when albums.json carries another bundle key', async () => {
    const res = await loadAlbums('/data/', bundle(), fakeFetch({ 'albums.manifest.json': smallManifest, 'albums.json': { ...small, bundleKey: 'zzz' } }, []));
    expect(res.status).toBe('mismatch');
  });

  it('reports a damaged albums file as unusable, not as a network failure', async () => {
    const res = await loadAlbums('/data/', bundle(), fakeFetch({ 'albums.manifest.json': smallManifest, 'albums.json': { ...small, genres: {} } }, []));
    expect(res.status).toBe('mismatch');
  });

  it('reports a network failure separately so it can be retried', async () => {
    const res = await loadAlbums('/data/', bundle(), fakeFetch({}, []));
    expect(res).toMatchObject({ status: 'failed', message: expect.stringContaining('404') });
  });

  it('reports a mismatch when the artist lists disagree with the manifest node order', async () => {
    const other = { ...smallManifest, nodeOrder: { artistFirstNode: 9, artistSlots: 3 } };
    const res = await loadAlbums('/data/', bundle(), fakeFetch({ 'albums.manifest.json': other, 'albums.json': small }, []));
    expect(res).toMatchObject({ status: 'mismatch', reason: expect.stringContaining('node 9') });
  });

  it('reports a mismatch when the artist slots run past the bundle\'s nodes', async () => {
    const short = { ...smallManifest, bundle: { ...smallManifest.bundle, counts: { ...smallManifest.bundle.counts, nodes: 12 } } };
    const res = await loadAlbums('/data/', bundle({ counts: { nodes: 12, genres: 10, artists: 3, edges: 5 } }), fakeFetch({ 'albums.manifest.json': short, 'albums.json': small }, []));
    expect(res).toMatchObject({ status: 'mismatch', reason: expect.stringContaining('past') });
  });

  it('reports a malformed number in albums.json as unusable data', async () => {
    const broken = structuredClone(small) as Record<string, any>;
    broken.artists.albums[0] = 2 ** 31 + 1;
    const res = await loadAlbums('/data/', bundle(), fakeFetch({ 'albums.manifest.json': smallManifest, 'albums.json': broken }, []));
    expect(res.status).toBe('mismatch');
  });
});
