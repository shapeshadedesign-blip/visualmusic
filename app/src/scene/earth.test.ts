import { describe, expect, it } from 'vitest';
import type { Graph } from '../data/graph';
import type { Origins } from '../data/origins';
import { KIND_ARTIST, KIND_GENRE } from '../data/types';
import { fromLatLon, layoutEarth, offsetOnSphere } from './earth';
import type { GlobeLayout } from './globe';

const latLon = (v: number[]): { lat: number; lon: number } => ({ lat: (Math.asin(v[1] as number / Math.hypot(...(v as [number, number, number]))) * 180) / Math.PI, lon: (Math.atan2(v[0] as number, v[2] as number) * 180) / Math.PI });
const at = (l: GlobeLayout, i: number): number[] => [l.positions[3 * i] as number, l.positions[3 * i + 1] as number, l.positions[3 * i + 2] as number];

describe('fromLatLon', () => {
  it('has the equator and the prime meridian at the front, east to the right and north up', () => {
    expect(fromLatLon(0, 0)).toEqual([0, 0, 1]);
    const east = fromLatLon(0, 90);
    expect(east[0]).toBeCloseTo(1, 9);
    const north = fromLatLon(90, 0);
    expect(north[1]).toBeCloseTo(1, 9);
  });
});

describe('offsetOnSphere', () => {
  it('moves north, east, and stays a unit vector', () => {
    const c = fromLatLon(45, 20);
    const n = latLon(offsetOnSphere(c, 0.1, Math.PI / 2));
    expect(n.lat).toBeGreaterThan(45);
    expect(n.lon).toBeCloseTo(20, 0);
    const e = latLon(offsetOnSphere(c, 0.1, 0));
    expect(e.lon).toBeGreaterThan(20);
    expect(Math.hypot(...offsetOnSphere(c, 0.3, 1.1))).toBeCloseTo(1, 9);
  });

  it('is an exact angle away', () => {
    const c = fromLatLon(-30, 100);
    const p = offsetOnSphere(c, 0.25, 2);
    const dot = c[0] * p[0] + c[1] * p[1] + c[2] * p[2];
    expect(Math.acos(dot)).toBeCloseTo(0.25, 9);
  });

  it('works at a pole', () => {
    const p = offsetOnSphere(fromLatLon(90, 0), 0.1, 0.5);
    expect(p.every(Number.isFinite)).toBe(true);
  });
});

/** Genres 0 jazz (origin New Orleans), 1 bebop (child of jazz, none), 2 fusion (child of bebop, none), 3 lone (no origin, no parent), 4 samba (Rio), 5 more jazz (own origin, same place as jazz). Artists 6, 7 of jazz; 8 of nothing. */
function fixture(): { g: Graph; o: Origins; base: GlobeLayout } {
  const n = 9;
  const z = new Float32Array(n);
  z[4] = 100;
  const kind = new Uint8Array(n).fill(KIND_ARTIST);
  for (let i = 0; i < 6; i++) kind[i] = KIND_GENRE;
  const parent = new Int32Array(n).fill(-1);
  parent[1] = 0;
  parent[2] = 1;
  const anchor = new Int32Array(n).fill(-1);
  anchor[6] = 0;
  anchor[7] = 0;
  const g = {
    count: n,
    genreCount: 6,
    nodes: { x: new Float32Array([0, 10, 20, 100, -50, 5, 12, -12, 300]), y: new Float32Array([0, 5, -5, 100, 50, 5, 3, -3, 0]), z, kind, parent, anchor, flags: new Uint8Array(n) },
  } as unknown as Graph;
  const o: Origins = { nodes: [0, 4, 5], lat: [29.95, -22.9, 29.95], lon: [-90.07, -43.17, -90.07], place: [0, 1, 0], via: [0, 0, 0], places: ['New Orleans', 'Rio de Janeiro'] };
  const base: GlobeLayout = { radius: 400, bodyRadius: 350, outerRadius: 420, positions: new Float32Array(n * 3), islandDir: null };
  return { g, o, base };
}

describe('layoutEarth', () => {
  const { g, o, base } = fixture();
  const l = layoutEarth(g, o, base);

  it('puts a genre alone at its place exactly, at the surface radius', () => {
    const p = latLon(at(l, 4));
    expect(p.lat).toBeCloseTo(-22.9, 3);
    expect(p.lon).toBeCloseTo(-43.17, 3);
    // era 100 stands higher
    expect(Math.hypot(...(at(l, 4) as [number, number, number]))).toBeGreaterThan(400);
  });

  it('puts the genres that share a place near it, and not on top of each other', () => {
    const jazz = [0, 5, 1, 2].map((i) => latLon(at(l, i)));
    for (const p of jazz) {
      expect(Math.abs(p.lat - 29.95)).toBeLessThan(5);
      expect(Math.abs(p.lon + 90.07)).toBeLessThan(6);
    }
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
      const a = at(l, [0, 5, 1, 2][i] as number);
      const b = at(l, [0, 5, 1, 2][j] as number);
      expect(Math.hypot(a[0] as number - (b[0] as number), a[1] as number - (b[1] as number), a[2] as number - (b[2] as number))).toBeGreaterThan(1);
    }
  });

  it('puts a genre with no origin in its line in the unknown region, away from the places', () => {
    const p = latLon(at(l, 3));
    expect(p.lat).toBeCloseTo(-12, 0);
    expect(p.lon).toBeCloseTo(-140, 0);
  });

  it('puts artists round their genre', () => {
    const genre = at(l, 0);
    for (const i of [6, 7]) {
      const a = at(l, i);
      const d = Math.hypot(a[0] as number - (genre[0] as number), a[1] as number - (genre[1] as number), a[2] as number - (genre[2] as number));
      expect(d).toBeGreaterThan(0);
      expect(d).toBeLessThan(400 * 0.3);
    }
  });

  it('puts an artist with no genre in the unknown region', () => {
    const p = latLon(at(l, 8));
    expect(Math.abs(p.lat + 12)).toBeLessThan(15);
    expect(Math.abs(p.lon + 140)).toBeLessThan(20);
  });

  it('gives a finite position to every node and keeps the base radii', () => {
    expect([...l.positions].every(Number.isFinite)).toBe(true);
    expect(l.radius).toBe(400);
    expect(l.bodyRadius).toBe(350);
  });

  it('survives a loop in the parent links', () => {
    const f = fixture();
    (f.g.nodes.parent as Int32Array)[0] = 2;
    f.o.nodes = [4];
    f.o.lat = [1];
    f.o.lon = [1];
    f.o.place = [0];
    f.o.via = [0];
    expect([...layoutEarth(f.g, f.o, f.base).positions].every(Number.isFinite)).toBe(true);
  });
});
