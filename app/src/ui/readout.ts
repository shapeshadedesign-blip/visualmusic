import type { Graph } from '../data/graph';
import { edgeCountsOf } from '../data/graph';
import { KIND_ARTIST, YEAR_KIND_ARTIST, YEAR_KIND_INFERRED, YEAR_KIND_NONE, YEAR_KIND_SOURCE } from '../data/types';
import { EDGE_TYPE_NAMES } from '../scene/uniforms';
import { h } from './dom';

const RELIABILITY: Record<number, string> = {
  [YEAR_KIND_SOURCE]: 'Source-dated',
  [YEAR_KIND_ARTIST]: 'Artist-derived',
  [YEAR_KIND_INFERRED]: 'Inferred',
  [YEAR_KIND_NONE]: 'None',
};

const RELIABILITY_NOTE: Record<number, string> = {
  [YEAR_KIND_SOURCE]: 'from Wikidata or DBpedia',
  [YEAR_KIND_ARTIST]: 'from the career start',
  [YEAR_KIND_INFERRED]: 'estimated from related genres',
  [YEAR_KIND_NONE]: 'no date known',
};

/** Describes how a node's year was obtained, for the readout. */
export function yearText(year: number, kind: number, noYear: number, effYear: number): { value: string; reliability: string; note: string } {
  const reliability = RELIABILITY[kind] ?? 'None';
  const note = RELIABILITY_NOTE[kind] ?? '';
  if (year === noYear) return { value: `shown at ${Math.round(effYear)}`, reliability, note };
  return { value: String(year), reliability, note };
}

/** The selection panel: name, kind, family, year and how far to trust it, degree and counts per edge type. */
export class Readout {
  readonly el: HTMLElement;
  private readonly body: HTMLElement;

  constructor(private readonly g: Graph, private readonly nameOf: (i: number) => string | null, private readonly familyColour: (i: number) => string, onClose: () => void, private readonly extra?: HTMLElement) {
    const close = h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Clear selection', text: 'Clear' });
    close.addEventListener('click', onClose);
    this.body = h('div', { class: 'readout-body' });
    this.el = h('aside', { class: 'panel readout', 'aria-label': 'Selected node', 'aria-live': 'polite', hidden: true }, h('div', { class: 'panel-head' }, h('span', { class: 'panel-title', text: 'Selection' }), close), this.body);
  }

  show(i: number | null): void {
    this.el.hidden = i === null;
    if (i === null) return;
    const g = this.g;
    const n = g.nodes;
    const fam = g.manifest.families[n.family[i] as number];
    const y = yearText(n.year[i] as number, n.yearKind[i] as number, g.manifest.noYear, g.effYear[i] as number);
    const counts = edgeCountsOf(g, i);
    const name = this.nameOf(i);
    const rows: [string, Node | string][] = [
      ['Kind', n.kind[i] === KIND_ARTIST ? 'Artist' : 'Genre'],
      ['Family', h('span', { class: 'fam' }, h('span', { class: 'dot', style: `background:${this.familyColour(i)}` }), fam?.name ?? 'Unknown')],
      ['Year', y.value],
      ['Year reliability', `${y.reliability}, ${y.note}`],
      ['Connections', `${n.degree[i]}`],
    ];
    const list = h('dl', { class: 'kv' });
    for (const [k, v] of rows) list.append(h('dt', { text: k }), h('dd', {}, v));
    const edgeList = h('dl', { class: 'kv counts' });
    counts.forEach((c, t) => {
      if (c > 0) edgeList.append(h('dt', { text: EDGE_TYPE_NAMES[t] ?? String(t) }), h('dd', { text: c.toLocaleString('en-GB') }));
    });
    this.body.replaceChildren(h('h3', { class: 'node-name', text: name ?? `Node ${i}` }), list, ...(this.extra ? [this.extra] : []), h('h4', { text: 'Connections by type' }), edgeList);
  }
}
