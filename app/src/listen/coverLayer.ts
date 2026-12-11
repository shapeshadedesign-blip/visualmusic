import { h } from '../ui/dom';
import { coverUrl } from './cover';

export interface CoverItem {
  album: number;
  owner: number | null;
  /** The node the cover sits at on the map: the credited artist, or the genre itself when no artist is known. */
  at: number;
  title: string;
  mbid: string;
  artistName: string | null;
  /** Family colour of the artist, for the frame. */
  colour: string | null;
  /** Set when the covers float round the node in a ring (an artist's albums) instead of being spread over the map. */
  ring?: { index: number; count: number };
}

export interface Point {
  x: number;
  y: number;
  /** In front of the camera. */
  visible: boolean;
}

export const COVER_SIZE = 44;

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** True when the middle of a cover at top-left (x, y) lies under one of the boxes (the interface panels). Pure. */
export function underPanel(x: number, y: number, boxes: readonly Box[], size = COVER_SIZE): boolean {
  const cx = x + size / 2;
  const cy = y + size / 2;
  return boxes.some((b) => cx >= b.x0 && cx <= b.x1 && cy >= b.y0 && cy <= b.y1);
}
const GAP = 4;
const MIN_GAP_MS = 110;
const RING_DIRECTIONS: [number, number][] = [[0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]];

/**
 * Top-left corners for covers centred on `points`, in order, so that none overlaps another: a cover that would
 * sit on an earlier one steps out to the nearest free place (up to three rings away). Covers behind the camera get
 * null. Everything is kept inside the stage. Pure, so the placement can be tested without a page.
 */
export function placeCovers(points: readonly Point[], width: number, height: number, size = COVER_SIZE): ({ x: number; y: number } | null)[] {
  const step = size + GAP;
  const placed: { x: number; y: number }[] = [];
  const clash = (x: number, y: number): boolean => placed.some((p) => Math.abs(p.x - x) < step && Math.abs(p.y - y) < step);
  const clampX = (x: number): number => Math.min(Math.max(x, 0), Math.max(0, width - size));
  const clampY = (y: number): number => Math.min(Math.max(y, 0), Math.max(0, height - size));
  return points.map((p) => {
    if (!p.visible) return null;
    const cx = p.x - size / 2;
    const cy = p.y - size / 2;
    let best: { x: number; y: number } | null = null;
    for (let ring = 0; ring <= 3 && best === null; ring++) {
      const dirs: [number, number][] = ring === 0 ? [[0, 0]] : RING_DIRECTIONS;
      for (const [dx, dy] of dirs) {
        const x = clampX(cx + dx * step * ring);
        const y = clampY(cy + dy * step * ring);
        if (!clash(x, y)) {
          best = { x, y };
          break;
        }
      }
    }
    // Nowhere free nearby: leave it where it belongs rather than lose it.
    const spot = best ?? { x: clampX(cx), y: clampY(cy) };
    placed.push(spot);
    return spot;
  });
}

/** Smallest distance from the node to the middle of a cover in a ring, in css pixels. */
const RING_MIN_RADIUS = 66;

/**
 * Top-left corners for `count` covers floating in a ring round a node at (cx, cy), the first straight above it,
 * spaced evenly and kept inside the stage. The ring grows with the count so covers never touch. Pure.
 */
export function ringCovers(cx: number, cy: number, count: number, width: number, height: number, size = COVER_SIZE): { x: number; y: number }[] {
  const radius = Math.max(RING_MIN_RADIUS, (count * (size + GAP)) / (2 * Math.PI));
  const out: { x: number; y: number }[] = [];
  for (let k = 0; k < count; k++) {
    const a = -Math.PI / 2 + (2 * Math.PI * k) / Math.max(count, 1);
    const x = cx + Math.cos(a) * radius - size / 2;
    const y = cy + Math.sin(a) * radius - size / 2;
    out.push({ x: Math.min(Math.max(x, 0), Math.max(0, width - size)), y: Math.min(Math.max(y, 0), Math.max(0, height - size)) });
  }
  return out;
}

/**
 * Album covers on the map, for the selected genre: each sits where its artist sits, framed in the artist's family
 * colour. Small buttons in a layer that lets every other pointer event through to the map. A cover is requested
 * from the Cover Art Archive only when the layer is given the albums (see about.ts), and laid out when the view
 * moves, at most about 9 times a second.
 */
export class CoverLayer {
  readonly el: HTMLDivElement;
  private buttons: HTMLButtonElement[] = [];
  private tethers: SVGLineElement[] = [];
  private readonly lines: SVGSVGElement;
  private items: CoverItem[] = [];
  private timer = 0;
  private last = -1e9;
  private readonly pt = { x: 0, y: 0 };

  constructor(
    parent: HTMLElement,
    private readonly project: (node: number, out: { x: number; y: number }) => boolean,
    private readonly onOpen: (album: number, owner: number | null) => void,
    /** Where the interface panels are, in page coordinates; a cover that would sit under one is not shown. */
    private readonly avoid: () => readonly Box[] = () => [],
  ) {
    this.el = h('div', { class: 'covers' });
    this.lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.lines.setAttribute('class', 'cover-tethers');
    this.lines.setAttribute('aria-hidden', 'true');
    parent.append(this.el);
  }

  set(items: readonly CoverItem[]): void {
    this.items = [...items];
    this.buttons = this.items.map((item, i) => this.button(item, i));
    this.tethers = this.items.map((item) => {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('visibility', 'hidden');
      if (item.ring === undefined) line.setAttribute('display', 'none');
      return line;
    });
    this.lines.replaceChildren(...this.tethers);
    this.el.replaceChildren(this.lines, ...this.buttons);
    this.layout();
  }

  clear(): void {
    this.items = [];
    this.buttons = [];
    this.tethers = [];
    this.lines.replaceChildren();
    this.el.replaceChildren();
  }

  /** The view moved or the panels changed: lay out soon, not more often than the minimum gap. */
  invalidate(): void {
    if (this.items.length === 0 || this.timer !== 0) return;
    const wait = Math.max(0, MIN_GAP_MS - (performance.now() - this.last));
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      this.layout();
    }, wait);
  }

  private button(item: CoverItem, rank: number): HTMLButtonElement {
    const by = item.artistName === null ? '' : ` by ${item.artistName}`;
    const b = h('button', { type: 'button', class: 'cover', title: `${item.title}${by}`, 'aria-label': `Open ${item.title}${by}`, hidden: true });
    if (item.colour !== null) b.style.setProperty('--frame', item.colour);
    // The title shows only when there is no picture, as a fallback.
    const card = h('span', { class: 'cover-card' });
    if (item.ring !== undefined) {
      b.classList.add('floating');
      b.style.setProperty('--i', String(item.ring.index));
    }
    card.append(h('span', { class: 'cover-title', text: item.title }));
    b.append(card);
    const url = coverUrl(item.mbid);
    if (url === null) b.classList.add('no-cover');
    else {
      const img = h('img', { class: 'cover-thumb', alt: '', width: COVER_SIZE, height: COVER_SIZE, referrerpolicy: 'no-referrer', decoding: 'async', loading: 'lazy' });
      img.addEventListener('load', () => b.classList.add('loaded'));
      img.addEventListener('error', () => {
        img.remove();
        b.classList.add('no-cover');
      });
      img.src = url;
      card.append(img);
    }
    b.dataset.rank = String(rank + 1);
    b.addEventListener('click', () => this.onOpen(item.album, item.owner));
    return b;
  }

  private layout(): void {
    this.last = performance.now();
    const width = this.el.clientWidth;
    const height = this.el.clientHeight;
    const points: Point[] = this.items.map((item) => {
      const visible = this.project(item.at, this.pt);
      return { x: this.pt.x, y: this.pt.y, visible };
    });
    const ring = this.items[0]?.ring !== undefined;
    // A ring is round one node: the artist's. Its covers hide together when that node cannot be seen.
    const centre = points[0];
    const spots = ring && centre ? (centre.visible ? ringCovers(centre.x, centre.y, this.items.length, width, height) : points.map(() => null)) : placeCovers(points, width, height);
    const panels = this.avoid();
    const origin = panels.length > 0 ? this.el.getBoundingClientRect() : null;
    spots.forEach((s, i) => {
      const b = this.buttons[i] as HTMLButtonElement;
      const line = this.tethers[i] as SVGLineElement;
      if (s !== null && origin !== null && underPanel(s.x + origin.left, s.y + origin.top, panels)) s = null;
      if (s === null) {
        b.hidden = true;
        line.setAttribute('visibility', 'hidden');
        return;
      }
      b.hidden = false;
      b.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px)`;
      if (ring && centre) {
        line.setAttribute('x1', centre.x.toFixed(1));
        line.setAttribute('y1', centre.y.toFixed(1));
        line.setAttribute('x2', (s.x + COVER_SIZE / 2).toFixed(1));
        line.setAttribute('y2', (s.y + COVER_SIZE / 2).toFixed(1));
        line.setAttribute('visibility', 'visible');
      }
    });
  }
}
