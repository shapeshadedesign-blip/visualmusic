import type { Graph } from '../data/graph';
import { EDGE_STYLE, EDGE_TYPE_NAMES } from '../scene/uniforms';
import { NODE_FLAG_ISLAND } from '../data/types';
import type { Lens, LensRegistry } from '../lenses/lens';
import { h, rgbCss, svgNS } from './dom';
import { segmented, segmentedControl } from './segmented';
import type { Quality } from '../scene/governor';

export interface ControlsState {
  lens: string;
  quality: Quality;
  bloom: boolean;
  mono: boolean;
  showIsland: boolean;
  edgeOn: boolean[];
  /** "My library only": the library lens draws everything outside the library almost black. */
  libraryOnly: boolean;
  /** The map wrapped round a globe, or laid flat. */
  view: 'globe' | 'flat';
}

export interface ControlsHandlers {
  onLens(id: string): void;
  onLibraryOnly(on: boolean): void;
  onView(view: 'globe' | 'flat'): void;
  onQuality(q: Quality): void;
  onBloom(on: boolean): void;
  onMono(on: boolean): void;
  onIsland(show: boolean): void;
  onEdgeType(type: number, on: boolean): void;
  onAbout(): void;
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
  /** A line under the View choice that says what the globe is showing (or what went wrong); empty clears it. */
  setViewNote(text: string): void;
}

/**
 * `lenses` can grow after login: the Colour by buttons are rebuilt whenever the registry changes.
 * `account` is the library and login section, placed straight under the lens choice.
 */
export function createControlsPanel(g: Graph, lenses: LensRegistry, state: ControlsState, hd: ControlsHandlers, account?: HTMLElement): ControlsPanel {
  const legend = h('ul', { class: 'legend' });
  let islands = 0;
  for (let i = 0; i < g.count; i++) if (((g.nodes.flags[i] as number) & NODE_FLAG_ISLAND) !== 0) islands++;

  const libraryOnlyRow = toggle('t-library-only', 'My library only', state.libraryOnly, hd.onLibraryOnly);
  const lensHost = h('div', { class: 'lens-choice' });
  const renderLenses = (): void => {
    const control = segmentedControl('Colour lens', lenses.list().map((l) => ({ id: l.id, label: l.label })), state.lens, hd.onLens);
    control.el.classList.add('lenses');
    lensHost.replaceChildren(control.el);
    libraryOnlyRow.hidden = lenses.get('library') === undefined;
  };
  const lensSec = section('Colour by', lensHost, legend, libraryOnlyRow);
  renderLenses();
  lenses.onChange(renderLenses);

  const viewNote = h('p', { class: 'note', role: 'status', hidden: true });
  const viewSec = section(
    'View',
    segmented('Map view', [{ id: 'flat', label: 'Flat' }, { id: 'globe', label: 'Globe' }], state.view, (id) => hd.onView(id === 'flat' ? 'flat' : 'globe')),
    h('p', { class: 'note', text: window.matchMedia('(pointer: coarse)').matches ? 'Pinch to zoom. Drag to turn the globe, or to spin and tilt the flat map. With two fingers, twist to spin, and drag to tilt the globe or move the flat map.' : 'Scroll to zoom. Drag to turn the globe, or to spin and tilt the flat map from any side. Right-drag, middle-drag or shift-drag does the other one: pan the flat map, tilt and spin the globe.' }),
    viewNote,
  );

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

  // On a phone the controls start folded into one button, so the map is not hidden behind them.
  const folded = window.matchMedia('(max-width: 640px)').matches;
  const collapse = h('button', { type: 'button', class: 'collapse', 'aria-expanded': String(!folded), 'aria-label': folded ? 'Show controls' : 'Hide controls', text: 'Controls' });
  const body = h('div', { class: 'panel-body', hidden: folded }, lensSec, account, viewSec, qualitySec, layers, edgesSec, h('div', { class: 'panel-foot' }, about));
  collapse.addEventListener('click', () => {
    const open = collapse.getAttribute('aria-expanded') !== 'true';
    collapse.setAttribute('aria-expanded', String(open));
    collapse.setAttribute('aria-label', open ? 'Hide controls' : 'Show controls');
    body.hidden = !open;
  });
  const el = h('aside', { class: 'panel controls', 'aria-label': 'Controls' }, h('div', { class: 'panel-head' }, collapse), body);

  return {
    el,
    setViewNote(text) {
      viewNote.textContent = text;
      viewNote.hidden = text === '';
    },
    setLegend(lens, graph) {
      legend.replaceChildren();
      const entries = lens.legend(graph);
      if (lens.legendStyle === 'ramp') {
        const stops = entries.map((e) => `${rgbCss(e.colour)} ${((e.at ?? 0) * 100).toFixed(1)}%`).join(', ');
        const labelled = entries.filter((_, k) => k === 0 || k === 2 || k === 3 || k === entries.length - 1);
        legend.append(h('li', { class: 'ramp' }, h('span', { class: 'ramp-bar', style: `background: linear-gradient(90deg, ${stops})` }), h('span', { class: 'ramp-labels' }, ...labelled.map((e) => h('span', { text: e.label, style: `left:${((e.at ?? 0) * 100).toFixed(1)}%` })))));
        return;
      }
      for (const e of entries) legend.append(h('li', {}, h('span', { class: 'dot', style: `background:${rgbCss(e.colour)}` }), h('span', { text: e.label })));
    },
  };
}

function section(title: string, ...children: Node[]): HTMLElement {
  return h('section', { class: 'sec' }, h('h2', { text: title }), ...children);
}
