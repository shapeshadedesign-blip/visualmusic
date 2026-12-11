import type { Graph } from '../data/graph';
import { EDGE_STYLE, EDGE_TYPE_NAMES } from '../scene/uniforms';
import { NODE_FLAG_ISLAND } from '../data/types';
import type { Lens } from '../lenses/lens';
import { h, rgbCss, svgNS } from './dom';
import { PLATFORMS } from '../listen/platforms';
import type { PlatformPreference } from '../listen/preference';
import { segmented, segmentedControl } from './segmented';
import { YOU_LENS_ID, YOU_LENS_LABEL } from '../lenses/youIds';
import type { Quality } from '../scene/governor';

export interface ControlsState {
  lens: string;
  quality: Quality;
  bloom: boolean;
  mono: boolean;
  showIsland: boolean;
  edgeOn: boolean[];
}

export interface ControlsHandlers {
  onLens(id: string): void;
  onQuality(q: Quality): void;
  onBloom(on: boolean): void;
  onMono(on: boolean): void;
  onIsland(show: boolean): void;
  onEdgeType(type: number, on: boolean): void;
  onAbout(): void;
  /** Opens the "Your music" panel; the button is where focus returns on close. */
  onYouOpen(opener: HTMLElement): void;
  /** The layer toggle: true switches the colour lens to "Your listening", false returns to the lens used before. */
  onYouLayer(on: boolean): void;
  onYouDelete(): void;
}

/** What the "Your music" section shows once data is loaded. */
export interface YouControlView {
  /** For example "12,345 plays, 1,203 artists on the map". */
  line: string;
  /** For example "Loaded from this device". */
  note: string;
}

function toggle(id: string, label: string, checked: boolean, onChange: (on: boolean) => void, extra?: Node, count?: string): HTMLElement {
  const input = h('input', { type: 'checkbox', id, checked });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'row', for: id }, input, h('span', { class: 'box' }), extra, h('span', { class: 'row-label', text: label }), count ? h('span', { class: 'row-count', text: count }) : null);
}

/** A tiny sketch of how an edge type is drawn: curve direction and dash. */
function edgeSwatch(type: number): SVGElement {
  const [curv, , dash] = EDGE_STYLE[type] as [number, number, number, number];
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 30 12');
  svg.setAttribute('class', 'swatch');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(svgNS, 'path');
  p.setAttribute('d', `M1 6 Q15 ${6 - curv * 22} 29 6`);
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', type >= 2 && type <= 5 ? '1.4' : '1');
  if (dash > 0) p.setAttribute('stroke-dasharray', '3 2.4');
  svg.append(p);
  return svg;
}

export interface ControlsPanel {
  el: HTMLElement;
  setLegend(lens: Lens, g: Graph): void;
  /** Hides the platform choice when listening is not available (album data does not fit the bundle). */
  setListening(available: boolean): void;
  /** Shows the loaded data in the "Your music" section, or the empty entry for null; enables or disables the "Your listening" lens to match. */
  setYou(view: YouControlView | null): void;
  /** Hides the whole "Your music" section (the synthetic stress map has no real names to match). */
  setYouAvailable(available: boolean): void;
  /** Shows which colour lens is active (the layer toggle follows it). */
  setLens(id: string): void;
}

export function createControlsPanel(g: Graph, lenses: Lens[], state: ControlsState, hd: ControlsHandlers, pref: PlatformPreference): ControlsPanel {
  const legend = h('ul', { class: 'legend' });
  let islands = 0;
  for (let i = 0; i < g.count; i++) if (((g.nodes.flags[i] as number) & NODE_FLAG_ISLAND) !== 0) islands++;

  const lensControl = segmentedControl('Colour lens', [...lenses.map((l) => ({ id: l.id, label: l.label })), { id: YOU_LENS_ID, label: YOU_LENS_LABEL }], state.lens, hd.onLens);
  lensControl.el.classList.add('stack');
  lensControl.setDisabled(YOU_LENS_ID, true);
  const lensSec = section('Colour by', lensControl.el, legend);

  const youOpen = h('button', { type: 'button', class: 'link-button', text: 'Add your listening' });
  youOpen.addEventListener('click', () => hd.onYouOpen(youOpen));
  const youLine = h('p', { class: 'you-line' });
  const youNote = h('p', { class: 'note' });
  const youLayer = toggle('t-you', 'Show on the map', false, hd.onYouLayer);
  const youLayerInput = youLayer.querySelector('input') as HTMLInputElement;
  const youDelete = h('button', { type: 'button', class: 'link-button', text: 'Delete my data' });
  youDelete.addEventListener('click', hd.onYouDelete);
  const youLoaded = h('div', { class: 'you-loaded', hidden: true }, youLine, youNote, youLayer, h('div', { class: 'you-actions' }, youDelete));
  const youSec = section('Your music', youOpen, youLoaded);

  const platform = segmentedControl('Your platform', PLATFORMS.map((p) => ({ id: p.id, label: p.name })), pref.get() ?? '', (id) => pref.set(id as (typeof PLATFORMS)[number]['id']));
  platform.el.classList.add('grid');
  pref.onChange((p) => platform.set(p ?? ''));
  const platformSec = section('Your platform', platform.el, h('p', { class: 'note', text: 'Used by Open and Play here on albums. Saved in this browser only.' }));

  const qualitySec = section(
    'Quality',
    segmented('Render quality', [{ id: 'auto', label: 'Auto' }, { id: 'high', label: 'High' }, { id: 'low', label: 'Low' }], state.quality, (id) => hd.onQuality(id as Quality)),
    h('p', { class: 'note', text: 'Auto lowers resolution while the view moves.' }),
  );

  const layers = section(
    'Layers',
    toggle('t-island', 'Unconnected genres', state.showIsland, hd.onIsland, undefined, islands.toLocaleString('en-GB')),
    toggle('t-bloom', 'Bloom', state.bloom, hd.onBloom),
    toggle('t-mono', 'Mono white theme', state.mono, hd.onMono),
  );

  const edgeRows = g.manifest.edgeTypes.map((t) =>
    toggle(`t-edge-${t.index}`, EDGE_TYPE_NAMES[t.index] ?? t.name, state.edgeOn[t.index] ?? true, (on) => hd.onEdgeType(t.index, on), edgeSwatch(t.index), t.count.toLocaleString('en-GB')),
  );
  const edgesSec = section('Edge types', ...edgeRows, h('p', { class: 'note', text: 'Artist to genre edges show for the selection only.' }));

  const about = h('button', { type: 'button', class: 'link-button', text: 'About and data' });
  about.addEventListener('click', hd.onAbout);

  const collapse = h('button', { type: 'button', class: 'collapse', 'aria-expanded': 'true', 'aria-label': 'Hide controls', text: 'Controls' });
  const body = h('div', { class: 'panel-body' }, lensSec, youSec, platformSec, qualitySec, layers, edgesSec, h('div', { class: 'panel-foot' }, about));
  collapse.addEventListener('click', () => {
    const open = collapse.getAttribute('aria-expanded') !== 'true';
    collapse.setAttribute('aria-expanded', String(open));
    collapse.setAttribute('aria-label', open ? 'Hide controls' : 'Show controls');
    body.hidden = !open;
  });
  const el = h('aside', { class: 'panel controls', 'aria-label': 'Controls' }, h('div', { class: 'panel-head' }, collapse), body);

  return {
    el,
    setListening(available) {
      platformSec.hidden = !available;
    },
    setYouAvailable(available) {
      youSec.hidden = !available;
      if (!available) lensControl.setDisabled(YOU_LENS_ID, true);
    },
    setYou(view) {
      youLoaded.hidden = view === null;
      youOpen.textContent = view === null ? 'Add your listening' : 'Open Your music';
      lensControl.setDisabled(YOU_LENS_ID, view === null);
      if (view === null) return;
      youLine.textContent = view.line;
      youNote.textContent = view.note;
    },
    setLens(id) {
      lensControl.set(id);
      youLayerInput.checked = id === YOU_LENS_ID;
    },
    setLegend(lens, graph) {
      legend.replaceChildren();
      const entries = lens.legend(graph);
      if (lens.id === 'era') {
        const stops = entries.map((e) => `${rgbCss(e.colour)} ${((e.at ?? 0) * 100).toFixed(1)}%`).join(', ');
        const labelled = entries.filter((_, k) => k === 0 || k === 2 || k === 3 || k === entries.length - 1);
        legend.append(h('li', { class: 'ramp' }, h('span', { class: 'ramp-bar', style: `background: linear-gradient(90deg, ${stops})` }), h('span', { class: 'ramp-labels' }, ...labelled.map((e) => h('span', { text: e.label, style: `left:${((e.at ?? 0) * 100).toFixed(1)}%` })))));
        return;
      }
      if (lens.note) legend.append(h('li', { class: 'legend-note', text: lens.note }));
      for (const e of entries) legend.append(h('li', {}, h('span', { class: 'dot', style: `background:${rgbCss(e.colour)}` }), h('span', { text: e.label })));
    },
  };
}

function section(title: string, ...children: Node[]): HTMLElement {
  return h('section', { class: 'sec' }, h('h2', { text: title }), ...children);
}
