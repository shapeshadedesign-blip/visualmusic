import { describe, expect, it } from 'vitest';
import { TEST_MANIFEST } from '../testing/fixtures';
import { generateStress, syntheticLabels } from './stress';
import { buildGraph } from './graph';
import { EdgeType, KIND_ARTIST, KIND_GENRE, NODE_FLAG_ISLAND } from './types';

const N = 5000;
const bundle = generateStress(TEST_MANIFEST, N, 7);
const { nodes, edges } = bundle;

describe('generateStress', () => {
  it('produces the requested node count, with genres first and about a fifth of the nodes', () => {
    expect(nodes.x.length).toBe(N);
    const genres = nodes.kind.reduce((s, k) => s + (k === KIND_GENRE ? 1 : 0), 0);
    expect(genres).toBe(Math.round(N * 0.2));
    expect(nodes.kind[genres - 1]).toBe(KIND_GENRE);
    expect(nodes.kind[genres]).toBe(KIND_ARTIST);
    expect(bundle.manifest.counts).toMatchObject({ nodes: N, genres, artists: N - genres, edges: edges.type.length });
  });

  it('lands close to 2.5 edges per node', () => {
    expect(edges.type.length / N).toBeGreaterThan(2.2);
    expect(edges.type.length / N).toBeLessThan(2.6);
  });

  it('keeps every edge endpoint inside the node range and never connects a node to itself', () => {
    for (let e = 0; e < edges.type.length; e++) {
      const a = edges.pairs[2 * e] as number;
      const b = edges.pairs[2 * e + 1] as number;
      expect(a).toBeLessThan(N);
      expect(b).toBeLessThan(N);
      expect(a).not.toBe(b);
    }
  });

  it('sorts edges by type, then from, then to, like the bundle', () => {
    for (let e = 1; e < edges.type.length; e++) {
      const prev = [edges.type[e - 1], edges.pairs[2 * e - 2], edges.pairs[2 * e - 1]] as number[];
      const cur = [edges.type[e], edges.pairs[2 * e], edges.pairs[2 * e + 1]] as number[];
      const cmp = prev[0]! - cur[0]! || prev[1]! - cur[1]! || prev[2]! - cur[2]!;
      expect(cmp).toBeLessThan(0);
    }
  });

  it('follows the real edge-type mix: artist to genre dominates, and every type is present', () => {
    const counts = new Array<number>(8).fill(0);
    for (const t of edges.type) counts[t] = (counts[t] as number) + 1;
    expect(counts.every((c) => c > 0)).toBe(true);
    expect(counts[EdgeType.ArtistGenre]).toBeGreaterThan(edges.type.length * 0.5);
  });

  it('runs artist to genre edges from a genre to an artist', () => {
    for (let e = 0; e < edges.type.length; e++) {
      if (edges.type[e] !== EdgeType.ArtistGenre) continue;
      expect(nodes.kind[edges.pairs[2 * e] as number]).toBe(KIND_GENRE);
      expect(nodes.kind[edges.pairs[2 * e + 1] as number]).toBe(KIND_ARTIST);
    }
  });

  it('flags the isolated genres as the island and gives them no edges', () => {
    const g = buildGraph(bundle);
    let islands = 0;
    for (let i = 0; i < N; i++) {
      if (((nodes.flags[i] as number) & NODE_FLAG_ISLAND) === 0) continue;
      islands++;
      expect(g.adjStart[i + 1]! - g.adjStart[i]!).toBe(0);
    }
    expect(islands).toBeGreaterThan(0);
  });

  it('stores a degree equal to the number of incident edges', () => {
    const g = buildGraph(bundle);
    for (let i = 0; i < N; i += 37) expect(nodes.degree[i]).toBe(g.adjStart[i + 1]! - g.adjStart[i]!);
  });

  it('leaves some nodes undated and gives artists a family from their anchor genre', () => {
    expect(nodes.year.some((y) => y === -32768)).toBe(true);
    for (let i = (N * 0.2) | 0; i < N; i += 53) expect(nodes.family[i]).toBe(nodes.family[nodes.anchor[i] as number]);
  });

  it('is reproducible for a seed and different for another seed', () => {
    const again = generateStress(TEST_MANIFEST, N, 7);
    expect(Array.from(again.nodes.x.slice(0, 50))).toEqual(Array.from(nodes.x.slice(0, 50)));
    const other = generateStress(TEST_MANIFEST, N, 8);
    expect(Array.from(other.nodes.x.slice(0, 50))).not.toEqual(Array.from(nodes.x.slice(0, 50)));
  });

  it('puts the nodes of a family near each other: the median spread is well under the whole map', () => {
    const xs = Array.from(nodes.x).filter((_, i) => nodes.family[i] === 9 && ((nodes.flags[i] as number) & NODE_FLAG_ISLAND) === 0).sort((a, b) => a - b);
    expect(xs[Math.floor(xs.length * 0.75)]! - xs[Math.floor(xs.length * 0.25)]!).toBeLessThan(700);
  });
});

describe('syntheticLabels', () => {
  it('names every node, with distinct names', () => {
    const l = syntheticLabels(nodes, TEST_MANIFEST);
    expect(l.labels).toHaveLength(N);
    expect(new Set(l.labels).size).toBe(N);
    expect(l.ids[0]).toBe('stress:0');
  });
});
