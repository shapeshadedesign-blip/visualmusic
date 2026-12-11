import { h } from './dom';
import type { FrameStats } from '../scene/mapScene';

/** Corner brackets, the title block and the optional debug readout. */
export function createHud(): { el: HTMLElement; brand: HTMLElement; status: (text: string) => void; debug: (s: FrameStats, extra: string) => void; enableDebug: () => void } {
  const brackets = ['tl', 'tr', 'bl', 'br'].map((c) => h('span', { class: `bracket ${c}`, 'aria-hidden': 'true' }));
  const status = h('p', { class: 'readout-line', 'aria-live': 'polite' });
  const brand = h('header', { class: 'brand' }, h('h1', { text: 'Visual Music' }), status);
  const dbg = h('pre', { class: 'debug', hidden: true, text: 'waiting for the first frame stats' });
  const el = h('div', { class: 'hud' }, ...brackets, dbg);
  return {
    el,
    brand,
    status: (t) => (status.textContent = t),
    enableDebug: () => (dbg.hidden = false),
    debug(s, extra) {
      const rate = s.hidden ? 'paused (page hidden)' : s.idle ? 'idle, no frames' : `${s.fps.toFixed(0)} fps  ${s.frameMs.toFixed(1)} ms`;
      dbg.textContent = `${rate}\n${s.calls} draw calls  ratio ${s.ratio.toFixed(2)}  scale ${s.scale.toFixed(2)}\n${extra}`;
    },
  };
}
