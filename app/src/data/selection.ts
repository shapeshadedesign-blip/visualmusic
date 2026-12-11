import { neighboursOf, type Graph } from './graph';

/** Values of the per-node state texture, read by the node shader. */
export const STATE_NONE = 0;
/** Linked to one selected node. */
export const STATE_NEIGHBOUR = 1;
/** In the selection. */
export const STATE_SELECTED = 2;
/** Linked to two or more selected nodes: where the selection's neighbourhoods overlap. */
export const STATE_SHARED = 3;

/** Most edges drawn for a selection. A few hubs together would otherwise ask for tens of thousands of 28-segment curves. */
export const SELECTION_EDGE_CAP = 20000;

/** The selection after a shift-click on `node`: removed if it was in, added at the end if not. Order is kept; the input is not changed. */
export function toggleNode(selection: readonly number[], node: number): number[] {
  return selection.includes(node) ? selection.filter((n) => n !== node) : [...selection, node];
}

/**
 * How many selected nodes each other node is linked to, counting a member once however many edges join them.
 * Selected nodes themselves are left out.
 */
export function neighbourCounts(g: Graph, selection: readonly number[]): Map<number, number> {
  const members = new Set(selection);
  const counts = new Map<number, number>();
  for (const node of members) {
    for (const other of new Set(neighboursOf(g, node))) {
      if (members.has(other)) continue;
      counts.set(other, (counts.get(other) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Writes the state texture for a selection and returns the indices it touched, so the next call can clear them.
 * Members are STATE_SELECTED, nodes linked to one member STATE_NEIGHBOUR, nodes linked to several STATE_SHARED.
 */
export function markSelection(g: Graph, selection: readonly number[], state: Uint8Array): number[] {
  const touched: number[] = [];
  for (const [node, n] of neighbourCounts(g, selection)) {
    state[node] = n > 1 ? STATE_SHARED : STATE_NEIGHBOUR;
    touched.push(node);
  }
  for (const node of new Set(selection)) {
    state[node] = STATE_SELECTED;
    touched.push(node);
  }
  return touched;
}

/** Edge ids touching any selected node, each once (an edge between two members is not drawn twice), at most `cap`. */
export function selectionEdges(g: Graph, selection: readonly number[], cap = SELECTION_EDGE_CAP): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const node of new Set(selection)) {
    for (let k = g.adjStart[node] as number; k < (g.adjStart[node + 1] as number); k++) {
      if (out.length >= cap) return out;
      const e = g.adjEdges[k] as number;
      if (seen.has(e)) continue;
      seen.add(e);
      out.push(e);
    }
  }
  return out;
}
