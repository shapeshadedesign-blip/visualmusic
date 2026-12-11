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

/** Most nodes in a selection. The planner reads no more than this, and every edge of a larger set would not be drawn anyway. */
export const MAX_SELECTION = 50;

/** Whether `node` could be added: it is already in, or there is room. */
export function canAdd(selection: readonly number[], node: number): boolean {
  return selection.includes(node) || selection.length < MAX_SELECTION;
}

/**
 * The selection after a shift-click on `node`: removed if it was in, added at the end if not. Order is kept; the input is
 * not changed. A node is not added to a full selection (see MAX_SELECTION): the same nodes come back, as a new array.
 */
export function toggleNode(selection: readonly number[], node: number): number[] {
  if (selection.includes(node)) return selection.filter((n) => n !== node);
  return selection.length < MAX_SELECTION ? [...selection, node] : [...selection];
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

/**
 * Edge ids touching any selected node, each once (an edge between two members is not drawn twice), at most `cap`.
 * `truncated` is true when more edges exist than were returned, so the panel can say some are not drawn.
 */
export function selectionEdges(g: Graph, selection: readonly number[], cap = SELECTION_EDGE_CAP): { edges: number[]; truncated: boolean } {
  const seen = new Set<number>();
  const edges: number[] = [];
  for (const node of new Set(selection)) {
    for (let k = g.adjStart[node] as number; k < (g.adjStart[node + 1] as number); k++) {
      const e = g.adjEdges[k] as number;
      if (seen.has(e)) continue;
      if (edges.length >= cap) return { edges, truncated: true };
      seen.add(e);
      edges.push(e);
    }
  }
  return { edges, truncated: false };
}
