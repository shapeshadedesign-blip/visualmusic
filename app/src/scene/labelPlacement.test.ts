import { describe, expect, it } from 'vitest';
import { firstOverlap, inflate, insideAny, overlaps, type Rect } from './labelPlacement';

const r = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x0, y0, x1, y1 });

describe('label rectangles', () => {
  it('detects overlap, and not mere edge contact', () => {
    expect(overlaps(r(0, 0, 10, 10), r(5, 5, 15, 15))).toBe(true);
    expect(overlaps(r(0, 0, 10, 10), r(10, 0, 20, 10))).toBe(false);
  });
  it('finds the first overlapping rect in a list', () => {
    const list = [r(100, 100, 110, 110), r(0, 0, 20, 20)];
    expect(firstOverlap(r(10, 10, 30, 30), list)).toBe(list[1]);
    expect(firstOverlap(r(200, 200, 210, 210), list)).toBeNull();
  });
  it('keeps a label out of a panel margin once the panel is grown by that margin', () => {
    const panel = r(100, 0, 300, 400);
    const label = r(80, 10, 96, 26);
    expect(overlaps(label, panel)).toBe(false);
    expect(overlaps(label, inflate(panel, 6))).toBe(true);
  });
  it('knows whether a point lies inside any panel', () => {
    const panels = [r(0, 0, 50, 50), r(100, 100, 200, 200)];
    expect(insideAny(150, 150, panels)).toBe(true);
    expect(insideAny(75, 75, panels)).toBe(false);
  });
});
