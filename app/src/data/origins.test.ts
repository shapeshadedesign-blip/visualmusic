import { describe, expect, it } from 'vitest';
import { loadOrigins, parseOrigins } from './origins';
import type { Manifest } from './types';

const bundle = { counts: { nodes: 10, genres: 4, artists: 6, edges: 0 }, files: [{ name: 'nodes.bin', sha256: 'aaa' }, { name: 'labels.json', sha256: 'bbb' }] } as unknown as Manifest;

function file(): Record<string, unknown> {
  return {
    format: 'music-visual-origins',
    formatVersion: 1,
    bundle: { counts: { nodes: 10, genres: 4, artists: 6 }, sha256: { 'nodes.bin': 'aaa', 'labels.json': 'bbb' } },
    places: ['New Orleans', 'Brazil'],
    genres: { nodes: [0, 2], lat: [29.95, -10], lon: [-90.07, -52], place: [0, 1], via: [0, 1] },
  };
}

describe('parseOrigins', () => {
  it('reads a good file', () => {
    const r = parseOrigins(file(), bundle);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.origins.nodes).toEqual([0, 2]);
  });

  it('accepts every source from place of formation to the city its artists come from', () => {
    const f = file();
    (f.genres as { via: number[] }).via = [2, 3];
    const r = parseOrigins(f, bundle);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.origins.via).toEqual([2, 3]);
  });

  it.each<[string, (f: Record<string, unknown>) => void]>([
    ['another format', (f) => (f.format = 'x')],
    ['another version', (f) => (f.formatVersion = 2)],
    ['a changed checksum', (f) => ((f.bundle as { sha256: Record<string, string> }).sha256['nodes.bin'] = 'zzz')],
    ['no checksums', (f) => ((f.bundle as { sha256: Record<string, string> }).sha256 = {})],
    ['other counts', (f) => ((f.bundle as { counts: { nodes: number } }).counts.nodes = 11)],
    ['columns of different lengths', (f) => ((f.genres as { lat: number[] }).lat = [1])],
    ['nodes out of order', (f) => ((f.genres as { nodes: number[] }).nodes = [2, 0])],
    ['a node that is not a genre', (f) => ((f.genres as { nodes: number[] }).nodes = [0, 5])],
    ['a latitude out of range', (f) => ((f.genres as { lat: number[] }).lat = [91, 0])],
    ['a longitude out of range', (f) => ((f.genres as { lon: number[] }).lon = [0, 181])],
    ['not a number', (f) => ((f.genres as { lat: unknown[] }).lat = ['1', 2])],
    ['a place that does not exist', (f) => ((f.genres as { place: number[] }).place = [0, 2])],
    ['a source this reader does not know', (f) => ((f.genres as { via: number[] }).via = [0, 4])],
    ['a negative source', (f) => ((f.genres as { via: number[] }).via = [-1, 1])],
    ['a source that is not a whole number', (f) => ((f.genres as { via: number[] }).via = [0, 1.5])],
    ['a place name that is not text', (f) => (f.places = [1, 2])],
    ['a very long place name', (f) => (f.places = ['x'.repeat(500), 'y'])],
  ])('refuses %s', (_name, change) => {
    const f = file();
    change(f);
    expect(parseOrigins(f, bundle).ok).toBe(false);
  });

  it('refuses what is not an object', () => {
    expect(parseOrigins(null, bundle).ok).toBe(false);
    expect(parseOrigins([], bundle).ok).toBe(false);
  });
});

describe('loadOrigins', () => {
  it('reads the file from the data folder', async () => {
    let asked = '';
    const fetcher = (async (url: string) => {
      asked = url;
      return { ok: true, status: 200, json: async () => file() } as Response;
    }) as unknown as typeof fetch;
    const r = await loadOrigins('/data/', bundle, fetcher);
    expect(asked).toBe('/data/origins.json');
    expect(r.ok).toBe(true);
  });

  it('says why when the file is missing or the request fails', async () => {
    const missing = (async () => ({ ok: false, status: 404 }) as Response) as unknown as typeof fetch;
    const r = await loadOrigins('/data/', bundle, missing);
    expect(r).toEqual({ ok: false, reason: 'origins.json: HTTP 404' });
    const broken = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    expect(await loadOrigins('/data/', bundle, broken)).toEqual({ ok: false, reason: 'offline' });
  });
});
