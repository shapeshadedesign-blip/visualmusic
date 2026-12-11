import { describe, expect, it } from 'vitest';
import { COVER_SIZE, placeCovers, ringCovers, underPanel, type Point } from './coverLayer';

const at = (x: number, y: number, visible = true): Point => ({ x, y, visible });
const overlap = (a: { x: number; y: number }, b: { x: number; y: number }): boolean => Math.abs(a.x - b.x) < COVER_SIZE && Math.abs(a.y - b.y) < COVER_SIZE;

describe('placeCovers', () => {
  it('centres a cover on its point', () => {
    expect(placeCovers([at(300, 200)], 800, 600)).toEqual([{ x: 300 - COVER_SIZE / 2, y: 200 - COVER_SIZE / 2 }]);
  });

  it('gives null for a point behind the camera and keeps the others', () => {
    const out = placeCovers([at(100, 100, false), at(300, 300)], 800, 600);
    expect(out[0]).toBeNull();
    expect(out[1]).not.toBeNull();
  });

  it('steps covers apart when their points coincide, so none overlaps another', () => {
    const out = placeCovers(Array.from({ length: 10 }, () => at(400, 300)), 800, 600).filter((p): p is { x: number; y: number } => p !== null);
    expect(out).toHaveLength(10);
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) expect(overlap(out[i] as never, out[j] as never)).toBe(false);
  });

  it('keeps the first cover where it belongs and moves the later ones', () => {
    const out = placeCovers([at(400, 300), at(402, 301)], 800, 600);
    expect(out[0]).toEqual({ x: 400 - COVER_SIZE / 2, y: 300 - COVER_SIZE / 2 });
    expect(out[1]).not.toEqual(out[0]);
  });

  it('keeps every cover inside the stage', () => {
    const out = placeCovers([at(-50, -50), at(900, 700), at(0, 600)], 800, 600);
    for (const p of out) {
      expect(p).not.toBeNull();
      expect((p as { x: number }).x).toBeGreaterThanOrEqual(0);
      expect((p as { y: number }).y).toBeGreaterThanOrEqual(0);
      expect((p as { x: number }).x).toBeLessThanOrEqual(800 - COVER_SIZE);
      expect((p as { y: number }).y).toBeLessThanOrEqual(600 - COVER_SIZE);
    }
  });

  it('is the same for the same input', () => {
    const pts = [at(10, 10), at(12, 12), at(500, 400)];
    expect(placeCovers(pts, 800, 600)).toEqual(placeCovers(pts, 800, 600));
  });
});

describe('ringCovers', () => {
  const centre = (p: { x: number; y: number }): { x: number; y: number } => ({ x: p.x + COVER_SIZE / 2, y: p.y + COVER_SIZE / 2 });

  it('puts the first cover straight above the node', () => {
    const [first] = ringCovers(400, 300, 6, 800, 600);
    const c = centre(first as { x: number; y: number });
    expect(c.x).toBeCloseTo(400, 6);
    expect(c.y).toBeLessThan(300 - 60);
  });

  it('spreads the covers evenly round the node, all at one distance', () => {
    const spots = ringCovers(400, 300, 5, 800, 600).map(centre);
    const dists = spots.map((p) => Math.hypot(p.x - 400, p.y - 300));
    for (const d of dists) expect(d).toBeCloseTo(dists[0] as number, 6);
    expect(dists[0]).toBeGreaterThanOrEqual(66);
  });

  it('never lets two covers touch, however many', () => {
    for (const n of [1, 2, 3, 6, 12]) {
      const spots = ringCovers(400, 300, n, 2000, 2000);
      for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) {
        const a = spots[i] as { x: number; y: number };
        const b = spots[j] as { x: number; y: number };
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(COVER_SIZE);
      }
    }
  });

  it('keeps covers inside the stage when the node is at its edge', () => {
    for (const p of ringCovers(2, 2, 6, 800, 600)) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
    }
  });

  it('gives nothing for no covers', () => {
    expect(ringCovers(10, 10, 0, 800, 600)).toEqual([]);
  });
});

describe('underPanel', () => {
  const panel = [{ x0: 20, y0: 70, x1: 360, y1: 600 }];
  it('is true when the middle of the cover is inside a panel', () => {
    expect(underPanel(30, 80, panel)).toBe(true);
  });
  it('is false for a cover clear of every panel, or only touching an edge', () => {
    expect(underPanel(400, 80, panel)).toBe(false);
    expect(underPanel(-10, 10, panel)).toBe(false);
    expect(underPanel(0, 40, panel)).toBe(false);
  });
  it('is false when there are no panels', () => {
    expect(underPanel(30, 80, [])).toBe(false);
  });
});
