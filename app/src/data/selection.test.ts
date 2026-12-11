import { describe, expect, it } from 'vitest';
import { buildGraph } from './graph';
import { canAdd, markSelection, MAX_SELECTION, neighbourCounts, SELECTION_EDGE_CAP, selectionEdges, STATE_NEIGHBOUR, STATE_NONE, STATE_SELECTED, STATE_SHARED, toggleNode } from './selection';
import type { NodeColumns, RawBundle } from './types';
import { TEST_MANIFEST } from '../testing/fixtures';

/**
 * 0 - 1, 0 - 2, 1 - 2 (a triangle), 2 - 3, 3 - 4, and 0 - 1 a second time (another edge type between the same pair).
 * Node 5 is on its own.
 */
function graph() {
  const n = 6;
  const nodes: NodeColumns = {
    x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), size: new Float32Array(n),
    year: new Int16Array(n).fill(1990), degree: new Uint16Array(n), family: new Uint8Array(n), kind: new Uint8Array(n),
    yearKind: new Uint8Array(n), flags: new Uint8Array(n), depth: new Uint8Array(n),
    parent: new Int32Array(n).fill(-1), anchor: new Int32Array(n).fill(-1),
  };
  const pairs = Uint32Array.from([0, 1, 0, 2, 1, 2, 2, 3, 3, 4, 0, 1]);
  const raw: RawBundle = { manifest: TEST_MANIFEST, nodes, edges: { pairs, type: new Uint8Array(6), sources: new Uint8Array(6), flags: new Uint8Array(6) } };
  return buildGraph(raw);
}

describe('toggleNode', () => {
  it('adds a node at the end and removes one that is there, without changing the input', () => {
    const a: readonly number[] = [3, 1];
    expect(toggleNode(a, 7)).toEqual([3, 1, 7]);
    expect(toggleNode(a, 3)).toEqual([1]);
    expect(a).toEqual([3, 1]);
    expect(toggleNode([4], 4)).toEqual([]);
  });

  it('does not add past MAX_SELECTION, but still removes from a full selection', () => {
    const full = Array.from({ length: MAX_SELECTION }, (_, i) => i);
    const refused = toggleNode(full, 999);
    expect(refused).toEqual(full);
    expect(refused).not.toBe(full);
    expect(toggleNode(full.slice(0, MAX_SELECTION - 1), 999)).toHaveLength(MAX_SELECTION);
    expect(toggleNode(full, 0)).toHaveLength(MAX_SELECTION - 1);
  });
});

describe('canAdd', () => {
  it('is true for a node already in, or while there is room', () => {
    const full = Array.from({ length: MAX_SELECTION }, (_, i) => i);
    expect(MAX_SELECTION).toBe(50);
    expect(canAdd([], 1)).toBe(true);
    expect(canAdd(full.slice(1), 999)).toBe(true);
    expect(canAdd(full, 999)).toBe(false);
    expect(canAdd(full, 3)).toBe(true);
  });
});

describe('neighbourCounts', () => {
  const g = graph();

  it('counts how many members each node is linked to, once per member however many edges join them', () => {
    // 0 and 1 are joined twice; node 2 touches both members.
    const c = neighbourCounts(g, [0, 1]);
    expect(c.get(2)).toBe(2);
    expect(c.has(0) || c.has(1)).toBe(false);
    expect(c.size).toBe(1);
  });

  it('gives each neighbour of a single node a count of 1', () => {
    expect(Object.fromEntries(neighbourCounts(g, [2]))).toEqual({ 0: 1, 1: 1, 3: 1 });
  });

  it('is empty for no selection or an isolated node', () => {
    expect(neighbourCounts(g, []).size).toBe(0);
    expect(neighbourCounts(g, [5]).size).toBe(0);
  });

  it('does not count a node twice when it is listed twice', () => {
    expect(neighbourCounts(g, [2, 2]).get(3)).toBe(1);
  });
});

describe('markSelection', () => {
  const g = graph();

  it('marks members, single neighbours and shared neighbours, and reports what it touched', () => {
    const st = new Uint8Array(8);
    const touched = markSelection(g, [0, 4], st);
    // Node 0: members 0 and 4. Neighbours: 1 and 2 (of 0), 3 (of 4).
    expect([st[0], st[4]]).toEqual([STATE_SELECTED, STATE_SELECTED]);
    expect([st[1], st[2], st[3]]).toEqual([STATE_NEIGHBOUR, STATE_NEIGHBOUR, STATE_NEIGHBOUR]);
    expect([st[5], st[6]]).toEqual([STATE_NONE, STATE_NONE]);
    expect([...touched].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('marks a node linked to two members as shared', () => {
    const st = new Uint8Array(8);
    markSelection(g, [0, 3], st);
    expect(st[2]).toBe(STATE_SHARED);
    expect(st[1]).toBe(STATE_NEIGHBOUR);
    expect(st[4]).toBe(STATE_NEIGHBOUR);
  });

  it('keeps a member marked as selected even when it is linked to other members', () => {
    const st = new Uint8Array(8);
    markSelection(g, [0, 1, 2], st);
    expect([st[0], st[1], st[2]]).toEqual([STATE_SELECTED, STATE_SELECTED, STATE_SELECTED]);
    expect(st[3]).toBe(STATE_NEIGHBOUR);
  });

  it('lets the caller clear exactly what was touched', () => {
    const st = new Uint8Array(8);
    for (const i of markSelection(g, [2], st)) st[i] = 0;
    expect(Array.from(st).every((v) => v === 0)).toBe(true);
  });
});

describe('selectionEdges', () => {
  const g = graph();

  it('lists the edges of a node', () => {
    expect(selectionEdges(g, [4])).toEqual({ edges: [4], truncated: false });
    expect(selectionEdges(g, [5])).toEqual({ edges: [], truncated: false });
  });

  it('lists an edge between two members once', () => {
    const { edges } = selectionEdges(g, [0, 1]);
    expect(new Set(edges).size).toBe(edges.length);
    // Edges: 0-1 (twice), 0-2, 1-2.
    expect([...edges].sort()).toEqual([0, 1, 2, 5]);
  });

  it('stops at the cap and says so', () => {
    const r = selectionEdges(g, [0, 1, 2, 3, 4], 3);
    expect(r.edges).toHaveLength(3);
    expect(r.truncated).toBe(true);
    expect(selectionEdges(g, [0], 0)).toEqual({ edges: [], truncated: true });
  });

  it('is not truncated when the edges just fit, or when the only extra ones are repeats', () => {
    expect(selectionEdges(g, [4], 1).truncated).toBe(false);
    // Edges 0-1 (twice), 0-2, 1-2: four distinct edges, and the repeats of members' own edges are not extra ones.
    expect(selectionEdges(g, [0, 1], 4)).toMatchObject({ truncated: false });
    expect(selectionEdges(g, [0, 1], 3).truncated).toBe(true);
  });

  describe('at the default cap', () => {
    /** A hub, node 0, joined to every other node: n - 1 edges. */
    function star(n: number) {
      const nodes: NodeColumns = {
        x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), size: new Float32Array(n),
        year: new Int16Array(n).fill(1990), degree: new Uint16Array(n), family: new Uint8Array(n), kind: new Uint8Array(n),
        yearKind: new Uint8Array(n), flags: new Uint8Array(n), depth: new Uint8Array(n),
        parent: new Int32Array(n).fill(-1), anchor: new Int32Array(n).fill(-1),
      };
      const pairs = new Uint32Array(2 * (n - 1));
      for (let i = 1; i < n; i++) {
        pairs[2 * (i - 1)] = 0;
        pairs[2 * (i - 1) + 1] = i;
      }
      const m = n - 1;
      return buildGraph({ manifest: TEST_MANIFEST, nodes, edges: { pairs, type: new Uint8Array(m), sources: new Uint8Array(m), flags: new Uint8Array(m) } });
    }

    it('draws exactly SELECTION_EDGE_CAP edges and flags the rest as not drawn', () => {
      expect(SELECTION_EDGE_CAP).toBe(20000);
      const r = selectionEdges(star(SELECTION_EDGE_CAP + 2), [0]);
      expect(r.edges).toHaveLength(SELECTION_EDGE_CAP);
      expect(r.truncated).toBe(true);
    });

    it('is not flagged when there are exactly SELECTION_EDGE_CAP edges', () => {
      const r = selectionEdges(star(SELECTION_EDGE_CAP + 1), [0]);
      expect(r.edges).toHaveLength(SELECTION_EDGE_CAP);
      expect(r.truncated).toBe(false);
    });
  });
});
