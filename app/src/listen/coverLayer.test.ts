import { describe, expect, it } from 'vitest';
import { COVER_SIZE, placeCovers, type Point } from './coverLayer';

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
