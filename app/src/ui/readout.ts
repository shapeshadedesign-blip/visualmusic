import type { Graph } from '../data/graph';
import { edgeCountsOf } from '../data/graph';
import { neighbourCounts } from '../data/selection';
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
  /** The only live region: a short line ("2 selected"), so a rebuild of the panel is not read out in full. */
  private readonly live: HTMLElement;
  private readonly addButton: HTMLButtonElement;
  private readonly addHint: HTMLElement;
  private readonly notes: HTMLElement;
  /** Where focus goes after the panel is rebuilt because a chip was pressed: that chip's position. */
  private focusAfter: number | null = null;

  constructor(private readonly g: Graph, private readonly nameOf: (i: number) => string | null, private readonly familyColour: (i: number) => string, onClose: () => void, private readonly extra?: HTMLElement, onToggleAdd?: () => void) {
    const close = h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Clear selection', text: 'Clear' });
    close.addEventListener('click', onClose);
    this.body = h('div', { class: 'readout-body' });
    this.live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    this.addButton = h('button', { type: 'button', class: 'link-button add-button', 'aria-pressed': 'false', text: 'Add to selection' });
    this.addButton.addEventListener('click', () => onToggleAdd?.());
    this.addHint = h('p', { class: 'note', text: 'Click or tap nodes on the map to add them. Press the button again to stop.', hidden: true });
    this.notes = h('div', { class: 'readout-notes' });
    this.el = h('aside', { class: 'panel readout', 'aria-label': 'Selected node', hidden: true }, h('div', { class: 'panel-head' }, h('span', { class: 'panel-title', text: 'Selection' }), close), this.live, this.body);
  }

  /**
   * The button that turns on adding: while it is pressed, a click or tap on the map adds a node to the selection instead
   * of replacing it, which is what shift-click does with a mouse. Disabled, unless it is the way out, when the set is full.
   */
  setAdding(on: boolean, full: boolean): void {
    this.addButton.setAttribute('aria-pressed', String(on));
    this.addButton.classList.toggle('on', on);
    this.addButton.disabled = full && !on;
    this.addHint.hidden = !on;
  }

  /** Short plain notes under the selection: why a node was not added, or that some edges are not drawn. */
  setNotes(notes: readonly string[]): void {
    this.notes.replaceChildren(...notes.map((t) => h('p', { class: 'note warn', text: t })));
  }

  private tail(): HTMLElement[] {
    return [this.addButton, this.addHint, this.notes];
  }

  private applyFocus(target: () => HTMLElement | null | undefined): void {
    if (this.focusAfter === null) return;
    const el = target();
    this.focusAfter = null;
    el?.focus();
  }

  /**
   * The panel for two or more selected nodes: one chip per node (press it to take that node out), what the set holds,
   * and how many other nodes are linked to more than one member. Shift-click on the map adds and removes too.
   */
  showSet(nodes: readonly number[], onRemove: (node: number) => void): void {
    this.el.hidden = false;
    const g = this.g;
    const chips = h('ul', { class: 'chips' });
    let genres = 0;
    for (const [position, node] of nodes.entries()) {
      const artist = g.nodes.kind[node] === KIND_ARTIST;
      if (!artist) genres++;
      const name = this.nameOf(node) ?? `Node ${node}`;
      const remove = h('button', { type: 'button', class: 'chip', 'aria-label': `Remove ${name} from the selection` }, h('span', { class: 'dot', style: `background:${this.familyColour(node)}` }), h('span', { class: 'chip-name', text: name }), h('span', { class: 'chip-x', 'aria-hidden': 'true', text: '×' }));
      remove.addEventListener('click', () => {
        this.focusAfter = position;
        onRemove(node);
      });
      chips.append(h('li', {}, remove));
    }
    let shared = 0;
    for (const n of neighbourCounts(g, nodes).values()) if (n > 1) shared++;
    const rows: [string, string][] = [
      ['Genres', genres.toLocaleString('en-GB')],
      ['Artists', (nodes.length - genres).toLocaleString('en-GB')],
      ['Linked to more than one', shared.toLocaleString('en-GB')],
    ];
    const list = h('dl', { class: 'kv' });
    for (const [k, v] of rows) list.append(h('dt', { text: k }), h('dd', { text: v }));
    this.live.textContent = `${nodes.length} selected`;
    this.body.replaceChildren(h('h3', { class: 'node-name', text: `${nodes.length} selected` }), chips, list, ...this.tail(), ...(this.extra ? [this.extra] : []), h('p', { class: 'note', text: 'Shift-click a node to add or remove it. Click empty space to clear.' }));
    // Put focus on the chip now where the removed one was (or the last), so a keyboard user can go on removing.
    this.applyFocus(() => chips.querySelectorAll('button')[Math.min(this.focusAfter ?? 0, nodes.length - 1)] as HTMLElement | undefined);
  }

  show(i: number | null): void {
    this.el.hidden = i === null;
    if (i === null) {
      this.live.textContent = '';
      this.focusAfter = null;
      return;
    }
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
    this.live.textContent = `${name ?? `Node ${i}`} selected`;
    const heading = h('h3', { class: 'node-name', tabindex: -1, text: name ?? `Node ${i}` });
    this.body.replaceChildren(heading, list, ...this.tail(), ...(this.extra ? [this.extra] : []), h('h4', { text: 'Connections by type' }), edgeList, h('p', { class: 'note', text: 'Shift-click another node, or press Add to selection, to select several.' }));
    // The set dropped to one node: focus the heading, since the chip that was focused is gone.
    this.applyFocus(() => heading);
  }
}
