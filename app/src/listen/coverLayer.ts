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
}

export interface Point {
  x: number;
  y: number;
  /** In front of the camera. */
  visible: boolean;
}

export const COVER_SIZE = 44;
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

/**
 * Album covers on the map, for the selected genre: each sits where its artist sits, framed in the artist's family
 * colour. Small buttons in a layer that lets every other pointer event through to the map. A cover is requested
 * from the Cover Art Archive only when the layer is given the albums (see about.ts), and laid out when the view
 * moves, at most about 9 times a second.
 */
export class CoverLayer {
  readonly el: HTMLDivElement;
  private buttons: HTMLButtonElement[] = [];
  private items: CoverItem[] = [];
  private timer = 0;
  private last = -1e9;
  private readonly pt = { x: 0, y: 0 };

  constructor(
    parent: HTMLElement,
    private readonly project: (node: number, out: { x: number; y: number }) => boolean,
    private readonly onOpen: (album: number, owner: number | null) => void,
  ) {
    this.el = h('div', { class: 'covers' });
    // Under the interface panels, which come later in the page.
    const ui = parent.querySelector(':scope > .ui');
    parent.insertBefore(this.el, ui);
  }

  set(items: readonly CoverItem[]): void {
    this.items = [...items];
    this.buttons = this.items.map((item, i) => this.button(item, i));
    this.el.replaceChildren(...this.buttons);
    this.layout();
  }

  clear(): void {
    this.items = [];
    this.buttons = [];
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
    const fallback = h('span', { class: 'cover-title', text: item.title });
    b.append(fallback);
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
      b.append(img);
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
    const spots = placeCovers(points, width, height);
    spots.forEach((s, i) => {
      const b = this.buttons[i] as HTMLButtonElement;
      if (s === null) {
        b.hidden = true;
        return;
      }
      b.hidden = false;
      b.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px)`;
    });
  }
}
