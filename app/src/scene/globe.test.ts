import { describe, expect, it } from 'vitest';
import type { Graph } from '../data/graph';
import { NODE_FLAG_ISLAND } from '../data/types';
import { ALTITUDE_PER_Z, facing, flatPositions, layoutGlobe, polarAngle } from './globe';

/** A graph with only the columns the layout reads: a ring of nodes round the origin, plus an island far away. */
function stub(points: { x: number; y: number; z?: number; island?: boolean }[]): Graph {
  const n = points.length;
  const x = new Float32Array(points.map((p) => p.x));
  const y = new Float32Array(points.map((p) => p.y));
  const z = new Float32Array(points.map((p) => p.z ?? 0));
  const flags = new Uint8Array(points.map((p) => (p.island ? NODE_FLAG_ISLAND : 0)));
  return { count: n, nodes: { x, y, z, flags }, cloud: { minX: -100, maxX: 100, minY: -100, maxY: 100 } } as unknown as Graph;
}

const ring = (r: number, k: number, z = 0) => Array.from({ length: k }, (_, i) => ({ x: r * Math.cos((2 * Math.PI * i) / k), y: r * Math.sin((2 * Math.PI * i) / k), z }));
const at = (l: { positions: Float32Array }, i: number): [number, number, number] => [l.positions[3 * i] as number, l.positions[3 * i + 1] as number, l.positions[3 * i + 2] as number];

describe('polarAngle', () => {
  it('starts at the pole and grows with the distance', () => {
    expect(polarAngle(0, 100)).toBe(0);
    let prev = -1;
    for (let r = 0; r <= 500; r += 25) {
      const t = polarAngle(r, 100);
      expect(t).toBeGreaterThan(prev);
      expect(t).toBeLessThan(Math.PI);
      prev = t;
    }
  });

  it('keeps the share of the surface: the area inside an angle is the area inside the radius, scaled', () => {
    // Equal area: (1 - cos(theta)) / (1 - cos(thetaMax)) equals (r / ref)^2.
    const max = polarAngle(100, 100);
    for (const r of [20, 50, 80]) expect((1 - Math.cos(polarAngle(r, 100))) / (1 - Math.cos(max))).toBeCloseTo((r / 100) ** 2, 6);
  });

  it('is continuous where the main cloud ends', () => {
    expect(polarAngle(100.0001, 100)).toBeCloseTo(polarAngle(100, 100), 3);
  });
});

describe('layoutGlobe', () => {
  const g = stub([{ x: 0, y: 0 }, ...ring(60, 8), ...ring(95, 8), { x: 900, y: 0, island: true }, { x: 1000, y: 50, island: true }]);
  const l = layoutGlobe(g);

  it('puts the centre of the cloud at the front pole, at the surface radius', () => {
    const [x, y, z] = at(l, 0);
    expect(x).toBeCloseTo(0, 3);
    expect(y).toBeCloseTo(0, 3);
    expect(z).toBeCloseTo(l.radius, 3);
  });

  it('keeps the bearing: +x stays to the right and +y up, as seen from outside at the front', () => {
    const [rx, ry] = at(l, 1); // a node at +x
    expect(rx).toBeGreaterThan(0);
    expect(Math.abs(ry)).toBeLessThan(1e-3);
    const [ux, uy] = at(l, 3); // a node at +y (a quarter of the way round the ring of eight is index 3)
    expect(Math.abs(ux)).toBeLessThan(1e-3);
    expect(uy).toBeGreaterThan(0);
  });

  it('puts nodes at the surface radius when their era is zero, and higher for later eras', () => {
    const g2 = stub([{ x: 0, y: 0, z: 0 }, { x: 30, y: 0, z: 100 }, { x: -30, y: 0, z: -100 }, ...ring(80, 6)]);
    const l2 = layoutGlobe(g2);
    const len = (i: number): number => Math.hypot(...at(l2, i));
    expect(len(0)).toBeCloseTo(l2.radius, 3);
    expect(len(1) - len(0)).toBeCloseTo(100 * ALTITUDE_PER_Z, 2);
    expect(len(0) - len(2)).toBeCloseTo(100 * ALTITUDE_PER_Z, 2);
  });

  it('keeps the body below every node', () => {
    const g2 = stub([{ x: 0, y: 0, z: -250 }, ...ring(800, 6, 100)]);
    const l2 = layoutGlobe(g2);
    for (let i = 0; i < g2.count; i++) expect(Math.hypot(...at(l2, i))).toBeGreaterThan(l2.bodyRadius);
    expect(l2.outerRadius).toBeCloseTo(l2.radius + 100 * ALTITUDE_PER_Z, 6);
  });

  it('leaves the unconnected genres on the far side, and says where', () => {
    expect(l.islandDir).not.toBeNull();
    const [, , z] = l.islandDir as [number, number, number];
    expect(z).toBeLessThan(-0.9);
    expect(Math.hypot(...(l.islandDir as [number, number, number]))).toBeCloseTo(1, 6);
    const last = at(l, g.count - 1);
    expect(last[2]).toBeLessThan(0);
  });

  it('has no island direction when no node is unconnected', () => {
    expect(layoutGlobe(stub(ring(50, 12))).islandDir).toBeNull();
  });

  it('does not make a number of anything, even with every node at one spot', () => {
    const l2 = layoutGlobe(stub([{ x: 5, y: 5 }, { x: 5, y: 5 }]));
    expect([...l2.positions].every(Number.isFinite)).toBe(true);
  });
});

describe('flatPositions', () => {
  it('keeps x and y and stretches only the era', () => {
    const out = flatPositions(stub([{ x: 3, y: 4, z: 10 }]), 2.5);
    expect([...out]).toEqual([3, 4, 25]);
  });
});

describe('facing', () => {
  const body = 100;
  it('sees the point under the camera', () => {
    expect(facing(0, 0, 105, 0, 0, 1000, body)).toBe(1);
  });

  it('does not see the far side of the globe', () => {
    expect(facing(0, 0, -105, 0, 0, 1000, body)).toBe(0);
  });

  it('fades across the horizon', () => {
    // From 1000 away the horizon is at angle acos(100 / 1000) ~ 84.3 degrees from the point under the camera.
    const at = (deg: number): number => facing(105 * Math.sin((deg * Math.PI) / 180), 0, 105 * Math.cos((deg * Math.PI) / 180), 0, 0, 1000, body);
    expect(at(70)).toBe(1);
    expect(at(100)).toBe(0);
    const mid = at(85);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });

  it('sees a point close to the surface from a camera close to it, and not one over the horizon', () => {
    expect(facing(0, 0, 100, 0, 0, 130, body)).toBe(1);
    expect(facing(100, 0, 0, 0, 0, 130, body)).toBe(0);
  });
});
