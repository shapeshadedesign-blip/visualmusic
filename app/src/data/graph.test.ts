import { describe, expect, it } from 'vitest';
import { TEST_MANIFEST } from '../testing/fixtures';
import { buildAdjacency, buildGraph, datedYears, edgeCountsOf, neighboursOf } from './graph';
import type { NodeColumns, RawBundle } from './types';

function raw(): RawBundle {
  const n = 5;
  const nodes: NodeColumns = {
    x: Float32Array.from([0, 10, 20, 30, 500]), y: Float32Array.from([0, 5, 10, 15, 0]), z: new Float32Array(n), size: new Float32Array(n),
    year: Int16Array.from([1950, -32768, 1990, -32768, 2000]), degree: new Uint16Array(n),
    family: new Uint8Array(n), kind: Uint8Array.from([0, 0, 0, 1, 0]), yearKind: new Uint8Array(n),
    flags: Uint8Array.from([0, 0, 0, 0, 1]), depth: new Uint8Array(n), parent: new Int32Array(n).fill(-1),
    anchor: Int32Array.from([-1, -1, -1, 0, -1]),
  };
  // 0 -> 1 subclass, 0 -> 2 fusion, 3 <- 0 artist_genre
  const edges = { pairs: Uint32Array.from([0, 1, 0, 2, 0, 3]), type: Uint8Array.from([0, 4, 7]), sources: new Uint8Array(3), flags: new Uint8Array(3) };
  return { manifest: TEST_MANIFEST, nodes, edges };
}

describe('buildAdjacency', () => {
  it('lists every edge under both of its endpoints', () => {
    const { adjStart, adjEdges } = buildAdjacency(4, Uint32Array.from([0, 1, 1, 2, 0, 3]));
    const of = (i: number) => Array.from(adjEdges.subarray(adjStart[i], adjStart[i + 1])).sort();
    expect(of(0)).toEqual([0, 2]);
    expect(of(1)).toEqual([0, 1]);
    expect(of(2)).toEqual([1]);
    expect(of(3)).toEqual([2]);
  });

  it('gives an unconnected node an empty range', () => {
    const { adjStart } = buildAdjacency(3, Uint32Array.from([0, 1]));
    expect(adjStart[3]! - adjStart[2]!).toBe(0);
  });
});

describe('buildGraph', () => {
  const g = buildGraph(raw());

  it('counts the genres that come before the first artist', () => {
    expect(g.genreCount).toBe(3);
    expect(g.count).toBe(5);
  });

  it('derives effective years with the bundle rule for undated nodes', () => {
    expect(Array.from(g.effYear)).toEqual([1950, 1960, 1990, 1950, 2000]);
  });

  it('leaves the island of unconnected genres out of the cloud bounds', () => {
    expect(g.all.maxX).toBe(500);
    expect(g.cloud.maxX).toBeLessThan(500);
  });

  it('counts edges per type for a node', () => {
    const c = edgeCountsOf(g, 0);
    expect(c[0]).toBe(1);
    expect(c[4]).toBe(1);
    expect(c[7]).toBe(1);
    expect(c.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('lists neighbours from either direction of an edge', () => {
    expect(neighboursOf(g, 0).sort()).toEqual([1, 2, 3]);
    expect(neighboursOf(g, 3)).toEqual([0]);
  });

  it('keeps only nodes with their own year for the histogram', () => {
    expect(Array.from(datedYears(g))).toEqual([1950, 1990, 2000]);
  });
});
