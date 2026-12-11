/** Rectangle helpers for placing labels clear of each other and of the interface panels. */

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

/** First rect in the list that overlaps r, or null. */
export function firstOverlap(r: Rect, others: readonly Rect[]): Rect | null {
  for (const o of others) if (overlaps(r, o)) return o;
  return null;
}

/** Grows a rect by m on every side. */
export function inflate(r: Rect, m: number): Rect {
  return { x0: r.x0 - m, y0: r.y0 - m, x1: r.x1 + m, y1: r.y1 + m };
}

/** True when the point lies inside any of the rects. */
export function insideAny(x: number, y: number, rects: readonly Rect[]): boolean {
  for (const r of rects) if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return true;
  return false;
}
