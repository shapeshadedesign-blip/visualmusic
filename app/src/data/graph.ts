import { effectiveYears, yearToT } from './years';
import { KIND_GENRE, NODE_FLAG_ISLAND, type EdgeColumns, type Manifest, type NodeColumns, type RawBundle } from './types';

/** Decoded bundle plus the structures the renderer and interface derive once at load. */
export interface Graph {
  manifest: Manifest;
  nodes: NodeColumns;
  edges: EdgeColumns;
  count: number;
  genreCount: number;
  edgeCount: number;
  /** Year each node sits at on the timeline (see effectiveYears). */
  effYear: Float32Array;
  /** Timeline position 0..1 of effYear. */
  effT: Float32Array;
  /** Incident edges per node: edge ids of node i are adjEdges[adjStart[i] .. adjStart[i + 1]). */
  adjStart: Uint32Array;
  adjEdges: Uint32Array;
  /** Bounding box of the connected nodes with 1% of outliers trimmed at each end; the island of unconnected genres is left out. */
  cloud: { minX: number; maxX: number; minY: number; maxY: number };
  /** Bounding box of everything. */
  all: { minX: number; maxX: number; minY: number; maxY: number };
}

export function buildAdjacency(count: number, pairs: Uint32Array): { adjStart: Uint32Array; adjEdges: Uint32Array } {
  const m = pairs.length / 2;
  const adjStart = new Uint32Array(count + 1);
  for (let e = 0; e < m; e++) {
    adjStart[(pairs[2 * e] as number) + 1]!++;
    adjStart[(pairs[2 * e + 1] as number) + 1]!++;
  }
  for (let i = 0; i < count; i++) adjStart[i + 1]! += adjStart[i] as number;
  const fill = adjStart.slice(0, count);
  const adjEdges = new Uint32Array(m * 2);
  for (let e = 0; e < m; e++) {
    const a = pairs[2 * e] as number;
    const b = pairs[2 * e + 1] as number;
    adjEdges[fill[a]!++] = e;
    adjEdges[fill[b]!++] = e;
  }
  return { adjStart, adjEdges };
}

/** Bounding box of the nodes; a trim above 0 ignores that share of nodes at each end of each axis (outliers). */
function bounds(nodes: NodeColumns, skipIsland: boolean, trim = 0) {
  if (trim > 0) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < nodes.x.length; i++) {
      if (skipIsland && ((nodes.flags[i] as number) & NODE_FLAG_ISLAND) !== 0) continue;
      xs.push(nodes.x[i] as number);
      ys.push(nodes.y[i] as number);
    }
    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    const lo = Math.floor(xs.length * trim);
    const hi = Math.max(lo, xs.length - 1 - lo);
    return { minX: xs[lo] as number, maxX: xs[hi] as number, minY: ys[lo] as number, maxY: ys[hi] as number };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < nodes.x.length; i++) {
    if (skipIsland && ((nodes.flags[i] as number) & NODE_FLAG_ISLAND) !== 0) continue;
    const x = nodes.x[i] as number;
    const y = nodes.y[i] as number;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

export function buildGraph(raw: RawBundle): Graph {
  const { manifest, nodes, edges } = raw;
  const count = nodes.x.length;
  let genreCount = 0;
  while (genreCount < count && nodes.kind[genreCount] === KIND_GENRE) genreCount++;
  const effYear = effectiveYears(nodes, manifest.noYear);
  const effT = new Float32Array(count);
  for (let i = 0; i < count; i++) effT[i] = yearToT(effYear[i] as number, manifest.zMap);
  const { adjStart, adjEdges } = buildAdjacency(count, edges.pairs);
  return {
    manifest,
    nodes,
    edges,
    count,
    genreCount,
    edgeCount: edges.type.length,
    effYear,
    effT,
    adjStart,
    adjEdges,
    cloud: bounds(nodes, true, 0.01),
    all: bounds(nodes, false),
  };
}

/** Years of nodes that carry their own year, for the histogram (placeholder years would pile up at 1960). */
export function datedYears(g: Graph): Float32Array {
  const out: number[] = [];
  const noYear = g.manifest.noYear;
  for (let i = 0; i < g.count; i++) if (g.nodes.year[i] !== noYear) out.push(g.effYear[i] as number);
  return Float32Array.from(out);
}

/** Per-edge-type counts of the edges touching node i. */
export function edgeCountsOf(g: Graph, i: number): number[] {
  const out = new Array<number>(g.manifest.edgeTypes.length).fill(0);
  for (let k = g.adjStart[i] as number; k < (g.adjStart[i + 1] as number); k++) {
    const t = g.edges.type[g.adjEdges[k] as number] as number;
    out[t] = (out[t] as number) + 1;
  }
  return out;
}

/** Node indices at the other end of each edge touching i. */
export function neighboursOf(g: Graph, i: number): number[] {
  const out: number[] = [];
  for (let k = g.adjStart[i] as number; k < (g.adjStart[i + 1] as number); k++) {
    const e = g.adjEdges[k] as number;
    const a = g.edges.pairs[2 * e] as number;
    out.push(a === i ? (g.edges.pairs[2 * e + 1] as number) : a);
  }
  return out;
}
