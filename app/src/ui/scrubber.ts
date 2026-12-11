import type { Graph } from '../data/graph';
import { datedYears } from '../data/graph';
import { histogram, histogramEdges, tToYear, yearToT, type HistogramBin } from '../data/years';
import { h } from './dom';

export interface ScrubberHandlers {
  onChange(t: number): void;
}

const STEPS = 1000;
const PLAY_SECONDS = 26;

/** Range slider with a play button over a histogram of dated nodes per decade. */
export class Scrubber {
  readonly el: HTMLElement;
  private t = 1;
  private playing = false;
  private raf = 0;
  private lastTs = 0;
  private readonly bins: HistogramBin[];
  private readonly maxCount: number;
  private readonly canvas: HTMLCanvasElement;
  private readonly slider: HTMLInputElement;
  private readonly yearOut: HTMLElement;
  private readonly play: HTMLButtonElement;

  constructor(private readonly g: Graph, private readonly handlers: ScrubberHandlers) {
    const z = g.manifest.zMap;
    this.bins = histogram(datedYears(g), histogramEdges(z));
    this.maxCount = Math.max(1, ...this.bins.map((b) => b.count));
    let undated = 0;
    for (let i = 0; i < g.count; i++) if (g.nodes.year[i] === g.manifest.noYear) undated++;

    this.play = h('button', { type: 'button', class: 'play', 'aria-label': 'Play through time', text: 'Play' });
    this.play.addEventListener('click', () => (this.playing ? this.stop() : this.start()));
    this.slider = h('input', { type: 'range', min: 0, max: STEPS, step: 1, value: STEPS, 'aria-label': 'Show nodes up to this year' });
    this.slider.addEventListener('input', () => {
      this.stop();
      this.setT(Number(this.slider.value) / STEPS);
    });
    this.canvas = h('canvas', { class: 'hist', 'aria-hidden': 'true' });
    this.yearOut = h('output', { class: 'year-out', 'aria-live': 'off' });
    const note = h('span', { class: 'undated', text: `${undated.toLocaleString('en-GB')} undated nodes shown at 1960, or at their genre's year` });
    this.el = h(
      'section', { class: 'panel scrubber', 'aria-label': 'Time' },
      this.play,
      h('div', { class: 'track' }, this.canvas, this.slider, note),
      h('div', { class: 'year-box' }, h('span', { class: 'caption', text: 'Up to' }), this.yearOut),
    );
    this.setT(1, false);
    new ResizeObserver(() => this.draw()).observe(this.canvas);
  }

  get cutoffT(): number {
    return this.t;
  }

  setT(t: number, notify = true): void {
    this.t = Math.min(Math.max(t, 0), 1);
    this.slider.value = String(Math.round(this.t * STEPS));
    const year = Math.round(tToYear(this.t, this.g.manifest.zMap));
    this.yearOut.textContent = this.t >= 1 ? `${this.g.manifest.zMap.postYear}` : String(year);
    this.slider.setAttribute('aria-valuetext', `${this.yearOut.textContent}`);
    this.draw();
    if (notify) this.handlers.onChange(this.t);
  }

  private start(): void {
    if (this.t >= 1) this.setT(0);
    this.playing = true;
    this.play.textContent = 'Pause';
    this.play.setAttribute('aria-label', 'Pause');
    this.lastTs = performance.now();
    const step = (now: number): void => {
      if (!this.playing) return;
      this.setT(this.t + (now - this.lastTs) / 1000 / PLAY_SECONDS);
      this.lastTs = now;
      if (this.t >= 1) this.stop();
      else this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  stop(): void {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.play.textContent = 'Play';
    this.play.setAttribute('aria-label', 'Play through time');
  }

  /** Bars are placed on the same timeline the slider and the depth axis use. */
  /** Repaints the bars, for example after a theme change alters the accent colour. */
  redraw(): void {
    this.draw();
  }

  private draw(): void {
    const c = this.canvas;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(c.clientWidth * ratio));
    const hh = Math.max(1, Math.round(c.clientHeight * ratio));
    if (c.width !== w || c.height !== hh) {
      c.width = w;
      c.height = hh;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const style = getComputedStyle(this.el);
    const on = style.getPropertyValue('--accent').trim() || '#7fd6ff';
    const off = style.getPropertyValue('--line').trim() || '#445';
    ctx.clearRect(0, 0, w, hh);
    const z = this.g.manifest.zMap;
    for (const b of this.bins) {
      if (b.count === 0) continue;
      const x0 = yearToT(b.fromYear, z) * w;
      const x1 = Math.min(1, yearToT(Math.min(b.toYear, z.postYear), z)) * w;
      const height = Math.max(1, Math.sqrt(b.count / this.maxCount) * (hh - 2));
      ctx.fillStyle = yearToT(b.fromYear, z) <= this.t ? on : off;
      ctx.globalAlpha = yearToT(b.fromYear, z) <= this.t ? 0.75 : 0.6;
      ctx.fillRect(x0 + 1, hh - height, Math.max(1, x1 - x0 - 2 * ratio), height);
    }
    ctx.globalAlpha = 1;
  }
}
