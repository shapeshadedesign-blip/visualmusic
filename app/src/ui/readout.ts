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

/** The "You" block of the selection panel: plain rows, and optionally a few artists to jump to. */
export interface YouBlock {
  rows: [label: string, value: string][];
  /** For a genre: the visitor's top artists in it. */
  artists?: { node: number; name: string; value: string }[];
  artistsHeading?: string;
  note?: string;
}

/** Supplies the "You" block for a node, or null when there is nothing to say; set once data is loaded. */
export interface YouProvider {
  block(node: number): YouBlock | null;
  pick(node: number): void;
}

/** The selection panel: name, kind, family, year and how far to trust it, degree and counts per edge type. */
export class Readout {
  readonly el: HTMLElement;
  private readonly body: HTMLElement;
  private you: YouProvider | null = null;
  private current: number | null = null;

  constructor(private readonly g: Graph, private readonly nameOf: (i: number) => string | null, private readonly familyColour: (i: number) => string, onClose: () => void, private readonly extra?: HTMLElement) {
    const close = h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Clear selection', text: 'Clear' });
    close.addEventListener('click', onClose);
    this.body = h('div', { class: 'readout-body' });
    this.el = h('aside', { class: 'panel readout', 'aria-label': 'Selected node', 'aria-live': 'polite', hidden: true }, h('div', { class: 'panel-head' }, h('span', { class: 'panel-title', text: 'Selection' }), close), this.body);
  }

  /** Adds the "You" block to every selection (or removes it for null); the shown selection is redrawn. */
  setYou(provider: YouProvider | null): void {
    this.you = provider;
    if (this.current !== null) this.show(this.current);
  }

  private youBlock(i: number): Node | null {
    const b = this.you?.block(i);
    if (!b) return null;
    const rows = h('dl', { class: 'kv' });
    for (const [k, v] of b.rows) rows.append(h('dt', { text: k }), h('dd', { text: v }));
    const pick = this.you as YouProvider;
    const artists = b.artists?.length
      ? h(
          'div', {},
          h('h5', { text: b.artistsHeading ?? 'Your artists' }),
          h(
            'ol', { class: 'you-artists' },
            ...b.artists.map((a) => {
              const btn = h('button', { type: 'button', class: 'album' }, h('span', { class: 'album-main' }, h('span', { class: 'album-title', text: a.name }), h('span', { class: 'album-year', text: a.value })));
              btn.addEventListener('click', () => pick.pick(a.node));
              return h('li', {}, btn);
            }),
          ),
        )
      : null;
    return h('section', { class: 'you-block', 'aria-label': 'Your listening' }, h('h4', { text: 'You' }), rows, artists, b.note ? h('p', { class: 'note', text: b.note }) : null);
  }

  show(i: number | null): void {
    this.current = i;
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
    const you = this.youBlock(i);
    this.body.replaceChildren(h('h3', { class: 'node-name', text: name ?? `Node ${i}` }), list, ...(you ? [you] : []), ...(this.extra ? [this.extra] : []), h('h4', { text: 'Connections by type' }), edgeList);
  }
}
