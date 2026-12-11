import type { Graph } from '../data/graph';
import { KIND_GENRE, NODE_FLAG_ISLAND } from '../data/types';
import type { LabelStore } from '../data/labels';
import { labelBudget, lodFor } from './lod';
import { firstOverlap, inflate, insideAny, type Rect } from './labelPlacement';
import type { MapScene } from './mapScene';

export interface LabelContext {
  /** The selected nodes, in the order they were chosen. */
  selected: () => readonly number[];
  hovered: () => number;
  cutoffT: () => number;
  hideIsland: () => boolean;
  neighbours: (i: number) => number[];
  /** Rectangles (css pixels, stage coordinates) that labels must stay clear of: the interface panels. Cached by the caller. */
  avoid: () => readonly Rect[];
}

const CHAR_W = 6.4;
const MIN_GAP_MS = 110;
const PANEL_MARGIN = 6;
const OFFSETS: [number, number][] = [
  [14, -14],
  [-14, -14],
  [14, 14],
  [-14, 14],
];

interface Placed {
  node: number;
  x: number;
  y: number;
  ox: number;
  oy: number;
  cls: string;
}

/**
 * Sparse DOM labels: small monospaced tags with a leader line. Only the most notable genres that fit without
 * overlapping each other or the interface panels at the current zoom, plus the hovered and selected nodes.
 * Genres are stored most notable first, so candidates are taken in index order.
 *
 * Layout runs only when something it depends on changed (camera, selection, hover, cut-off, names), at most
 * about 9 times a second, on its own timer rather than every frame. A pass reads nothing from the DOM (panel
 * rectangles are cached by the caller) and then writes all elements in one go, so it cannot force a layout.
 */
export class LabelLayer {
  readonly el: HTMLDivElement;
  private pool: HTMLDivElement[] = [];
  private used = 0;
  private lastLayout = -1e9;
  private timer = 0;
  private readonly placed: Placed[] = [];
  private readonly rects: Rect[] = [];
  private readonly seen = new Set<number>();
  private readonly pt = { x: 0, y: 0 };

  constructor(host: HTMLElement, private readonly scene: MapScene, private readonly g: Graph, private readonly names: LabelStore, private readonly ctx: LabelContext) {
    this.el = document.createElement('div');
    this.el.className = 'labels';
    this.el.setAttribute('aria-hidden', 'true');
    host.appendChild(this.el);
    names.onChange(() => this.invalidate());
  }

  /** Something the layout depends on changed; lay out soon, not more often than the minimum gap. */
  invalidate(): void {
    if (this.timer !== 0) return;
    const wait = Math.max(0, MIN_GAP_MS - (performance.now() - this.lastLayout));
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      this.lastLayout = performance.now();
      this.layout();
    }, wait);
  }

  private layout(): void {
    this.placed.length = 0;
    this.rects.length = 0;
    this.seen.clear();
    if (this.names.state.status === 'ready' && !document.hidden) this.compute();
    this.write();
  }

  private compute(): void {
    const { w, h } = this.scene.size;
    const avoid = this.ctx.avoid();
    const pt = this.pt;
    const sel = this.ctx.selected();
    const hov = this.ctx.hovered();

    const place = (i: number, cls: string, force: boolean): boolean => {
      if (this.seen.has(i)) return false;
      const name = this.names.name(i);
      if (!name) return false;
      if (!this.scene.project(i, pt)) return false;
      if (pt.x < -20 || pt.y < -20 || pt.x > w + 20 || pt.y > h + 20) return false;
      if (!force && insideAny(pt.x, pt.y, avoid)) return false;
      const width = name.length * CHAR_W + 8;
      for (const [ox, oy] of OFFSETS) {
        const x0 = ox > 0 ? pt.x + ox : pt.x + ox - width;
        const rect: Rect = { x0, y0: pt.y + oy - 9, x1: x0 + width, y1: pt.y + oy + 7 };
        const hitsPanel = firstOverlap(inflate(rect, PANEL_MARGIN), avoid) !== null;
        if (force || (!hitsPanel && firstOverlap(rect, this.rects) === null)) {
          this.rects.push(rect);
          this.seen.add(i);
          this.placed.push({ node: i, x: pt.x, y: pt.y, ox, oy, cls });
          return true;
        }
      }
      return false;
    };

    for (const node of sel) place(node, 'is-selected', true);
    if (hov >= 0) place(hov, 'is-hover', true);

    const cutoff = this.ctx.cutoffT();
    const hideIsland = this.ctx.hideIsland();
    const usable = (i: number): boolean => (this.g.effT[i] as number) <= cutoff && !(hideIsland && ((this.g.nodes.flags[i] as number) & NODE_FLAG_ISLAND) !== 0);

    if (sel.length > 0) {
      // Genres linked to several selected nodes come first (they are where the selection overlaps), then the most notable.
      const members = new Set(sel);
      const links = new Map<number, number>();
      for (const node of members) {
        for (const i of new Set(this.ctx.neighbours(node))) {
          if (!members.has(i) && this.g.nodes.kind[i] === KIND_GENRE && usable(i)) links.set(i, (links.get(i) ?? 0) + 1);
        }
      }
      const near = [...links.keys()].sort((a, b) => (links.get(b) as number) - (links.get(a) as number) || a - b);
      const limit = Math.min(40, 14 + 6 * (members.size - 1));
      let n = 0;
      for (const i of near) {
        if (n >= limit) break;
        if (place(i, (links.get(i) as number) > 1 ? 'is-near is-shared' : 'is-near', false)) n++;
      }
    } else {
      const zoom = this.scene.homeDistance / this.scene.distance;
      const budget = labelBudget(zoom);
      // Genres the shader has already faded out by level of detail get no label.
      const limit = Math.min(this.g.genreCount, Math.ceil(lodFor(zoom, this.g.count).genreShare * this.g.genreCount));
      let n = 0;
      for (let i = 0; i < limit && n < budget; i++) {
        if (!usable(i)) continue;
        if (place(i, '', false)) n++;
      }
    }
  }

  /** All DOM writes of a pass, together. */
  private write(): void {
    const list = this.placed;
    this.used = list.length;
    for (let k = 0; k < list.length; k++) {
      const p = list[k] as Placed;
      let el = this.pool[k];
      if (!el) {
        el = document.createElement('div');
        el.innerHTML = '<i></i><span></span>';
        this.el.appendChild(el);
        this.pool[k] = el;
      }
      const text = el.lastElementChild as HTMLElement;
      if (el.dataset.node !== String(p.node)) {
        el.dataset.node = String(p.node);
        text.textContent = this.names.name(p.node);
      }
      const cls = `tag ${p.cls} ${p.ox < 0 ? 'left' : 'right'} ${p.oy < 0 ? 'up' : 'down'}`;
      if (el.className !== cls) el.className = cls;
      el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      if (el.style.display !== '') el.style.display = '';
    }
    for (let k = this.used; k < this.pool.length; k++) {
      const el = this.pool[k] as HTMLDivElement;
      if (el.style.display !== 'none') el.style.display = 'none';
    }
  }
}

/** Tracks the rectangles of interface elements without reading layout during a label pass. */
export function trackRects(elements: () => HTMLElement[]): { get: () => readonly Rect[]; refresh: () => void; dispose: () => void } {
  let rects: Rect[] = [];
  const refresh = (): void => {
    rects = elements()
      .filter((e) => e.isConnected && !e.hidden)
      .map((e) => {
        const r = e.getBoundingClientRect();
        return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
      })
      .filter((r) => r.x1 > r.x0 && r.y1 > r.y0);
  };
  const ro = new ResizeObserver(refresh);
  const watch = (): void => {
    ro.disconnect();
    for (const e of elements()) ro.observe(e);
    refresh();
  };
  window.addEventListener('resize', refresh);
  watch();
  return { get: () => rects, refresh: watch, dispose: () => (ro.disconnect(), window.removeEventListener('resize', refresh)) };
}
