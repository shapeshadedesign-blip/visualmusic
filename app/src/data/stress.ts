import { gaussian, makeRng } from './rng';
import { yearToT } from './years';
import { EdgeType, KIND_ARTIST, KIND_GENRE, NODE_FLAG_ISLAND, type EdgeColumns, type Manifest, type NodeColumns, type RawBundle } from './types';
import type { Labels } from './labels';

const GENRE_SHARE = 0.2;
const ISLAND_SHARE = 0.12;
const EDGES_PER_NODE = 2.5;
const NO_YEAR = -32768;

/**
 * Synthetic clustered data in the same shape as the real bundle, for measuring the 100k target.
 * Families, edge-type mix, year coverage and the island follow the real manifest; positions come
 * from a tree grown around each family centroid, so edges are short within a family and long across.
 */
export function generateStress(base: Manifest, count: number, seed = 1): RawBundle {
  const rng = makeRng(seed);
  const genreCount = Math.max(2, Math.round(count * GENRE_SHARE));
  const artistCount = count - genreCount;
  const fams = base.families;
  const nodes = emptyNodes(count);

  const famWeightG = weights(fams.map((f) => f.genres));
  const byFamily: number[][] = fams.map(() => []);
  const islandStart = Math.round(genreCount * (1 - ISLAND_SHARE));
  const children: number[][] = [];

  // Genres: each family's first genre is its root at the centroid, later ones hang off an earlier genre of the family.
  for (let i = 0; i < genreCount; i++) {
    const isIsland = i >= islandStart;
    const f = pick(famWeightG, rng);
    nodes.kind[i] = KIND_GENRE;
    nodes.family[i] = f;
    nodes.size[i] = 1 - Math.log1p(i) / Math.log1p(genreCount);
    nodes.parent[i] = -1;
    nodes.anchor[i] = -1;
    nodes.depth[i] = 255;
    children.push([]);
    if (isIsland) {
      const ang = rng() * Math.PI * 2;
      const r = 420 * Math.sqrt(rng());
      nodes.x[i] = 1700 + r * Math.cos(ang);
      nodes.y[i] = r * Math.sin(ang);
      nodes.flags[i] = NODE_FLAG_ISLAND;
      assignGenreYear(nodes, i, -1, rng);
      continue;
    }
    const members = byFamily[f] as number[];
    const c = fams[f]?.centroid ?? [0, 0];
    if (members.length === 0) {
      nodes.x[i] = c[0] + gaussian(rng) * 20;
      nodes.y[i] = c[1] + gaussian(rng) * 20;
      nodes.depth[i] = 0;
      assignGenreYear(nodes, i, -1, rng);
    } else {
      const p = members[Math.floor(Math.pow(rng(), 1.8) * members.length)] as number;
      const spread = 300 / (1 + (nodes.depth[p] as number) * 0.6);
      nodes.x[i] = (nodes.x[p] as number) + gaussian(rng) * spread * 0.5;
      nodes.y[i] = (nodes.y[p] as number) + gaussian(rng) * spread * 0.5;
      nodes.parent[i] = p;
      nodes.depth[i] = Math.min(254, (nodes.depth[p] as number) + 1);
      (children[p] as number[]).push(i);
      assignGenreYear(nodes, i, p, rng);
    }
    members.push(i);
  }

  // Artists: anchored on a genre (skewed to the notable ones), placed in a small cloud around it.
  const anchored = byFamily.flat();
  const artistsByFamily: number[][] = fams.map(() => []);
  for (let j = 0; j < artistCount; j++) {
    const i = genreCount + j;
    const a = anchored[Math.floor(Math.pow(rng(), 2.2) * anchored.length)] as number;
    nodes.kind[i] = KIND_ARTIST;
    nodes.family[i] = nodes.family[a] as number;
    (artistsByFamily[nodes.family[i] as number] as number[]).push(i);
    nodes.anchor[i] = a;
    nodes.parent[i] = -1;
    nodes.depth[i] = 255;
    nodes.size[i] = 0.8 * (1 - Math.log1p(j) / Math.log1p(artistCount));
    const reach = 18 + 140 * Math.pow(rng(), 3); // most artists sit close to their genre, a few far out
    nodes.x[i] = (nodes.x[a] as number) + gaussian(rng) * reach;
    nodes.y[i] = (nodes.y[a] as number) + gaussian(rng) * reach;
    const ay = nodes.year[a] as number;
    if (rng() < 0.12) {
      nodes.year[i] = NO_YEAR;
      nodes.yearKind[i] = 0;
    } else {
      const base0 = ay === NO_YEAR ? 1960 : ay;
      nodes.year[i] = Math.round(Math.min(2024, Math.max(1880, base0 + 10 + gaussian(rng) * 12)));
      nodes.yearKind[i] = 2;
    }
  }

  normaliseSpread(nodes, genreCount);

  // z from year, using the bundle's era map; undated nodes follow the README rule.
  for (let i = 0; i < count; i++) {
    const y = nodes.year[i] as number;
    let eff = 1960;
    if (y !== NO_YEAR) eff = y;
    else if (nodes.kind[i] === KIND_ARTIST) {
      const ay = nodes.year[nodes.anchor[i] as number] as number;
      if (ay !== NO_YEAR) eff = ay;
    }
    nodes.z[i] = (yearToT(eff, base.zMap) - 0.5) * base.zMap.span;
  }

  const edges = generateEdges(base, nodes, genreCount, artistCount, byFamily, artistsByFamily, children, rng);
  for (let e = 0; e < edges.type.length; e++) {
    for (const k of [2 * e, 2 * e + 1]) {
      const n = edges.pairs[k] as number;
      nodes.degree[n] = Math.min(65535, (nodes.degree[n] as number) + 1);
    }
  }

  const manifest: Manifest = {
    ...base,
    counts: { nodes: count, genres: genreCount, artists: artistCount, edges: edges.type.length },
    files: [],
  };
  return { manifest, nodes, edges };
}

/** Scales the map so the 99th percentile distance of connected genres from the origin is 1000, as in the real bundle. */
function normaliseSpread(nodes: NodeColumns, genreCount: number): void {
  const dist: number[] = [];
  for (let i = 0; i < genreCount; i++) if (((nodes.flags[i] as number) & NODE_FLAG_ISLAND) === 0) dist.push(Math.hypot(nodes.x[i] as number, nodes.y[i] as number));
  dist.sort((a, b) => a - b);
  const p99 = dist[Math.floor(dist.length * 0.99)] ?? 0;
  if (p99 <= 0) return;
  const k = 1000 / p99;
  for (let i = 0; i < nodes.x.length; i++) {
    nodes.x[i] = (nodes.x[i] as number) * k;
    nodes.y[i] = (nodes.y[i] as number) * k;
  }
}

function emptyNodes(n: number): NodeColumns {
  return {
    x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), size: new Float32Array(n),
    year: new Int16Array(n), degree: new Uint16Array(n), family: new Uint8Array(n), kind: new Uint8Array(n),
    yearKind: new Uint8Array(n), flags: new Uint8Array(n), depth: new Uint8Array(n),
    parent: new Int32Array(n), anchor: new Int32Array(n),
  };
}

function weights(v: number[]): number[] {
  const total = v.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  return v.map((x) => (acc += x / total));
}

function pick(cum: number[], rng: () => number): number {
  const r = rng();
  for (let i = 0; i < cum.length; i++) if (r <= (cum[i] as number)) return i;
  return cum.length - 1;
}

/** Real coverage: about 26% of genres source-dated, 3% artist-derived, 52% inferred, 19% none. */
function assignGenreYear(nodes: NodeColumns, i: number, parent: number, rng: () => number): void {
  const r = rng();
  if (r < 0.19) {
    nodes.year[i] = NO_YEAR;
    nodes.yearKind[i] = 0;
    return;
  }
  const py = parent >= 0 ? (nodes.year[parent] as number) : NO_YEAR;
  const start = py === NO_YEAR ? (rng() < 0.12 ? 700 + rng() * 1200 : 1900 + rng() * 70) : py + 3 + rng() * 22;
  nodes.year[i] = Math.round(Math.min(2020, start));
  nodes.yearKind[i] = r < 0.45 ? 1 : r < 0.48 ? 2 : 3;
}

/** Edge-type mix follows the real manifest. Output is sorted by type, then from, then to, like the bundle. */
function generateEdges(
  base: Manifest, nodes: NodeColumns, genreCount: number, artistCount: number,
  byFamily: number[][], artistsByFamily: number[][], children: number[][], rng: () => number,
): EdgeColumns {
  const count = nodes.x.length;
  const total = Math.round(count * EDGES_PER_NODE);
  const typeShare = base.edgeTypes.map((t) => t.count / base.counts.edges);
  const connected = byFamily.flat();
  const keys: Float64Array[] = [];
  const treeKeys = new Set<number>();
  const older = (a: number, b: number): [number, number] => ((nodes.year[a] as number) <= (nodes.year[b] as number) ? [a, b] : [b, a]);
  const sameFamilyGenre = (g: number): number => {
    const list = byFamily[nodes.family[g] as number] as number[];
    return list[Math.floor(Math.pow(rng(), 1.5) * list.length)] as number;
  };

  for (let t = 0; t < base.edgeTypes.length; t++) {
    const want = Math.round(total * (typeShare[t] ?? 0));
    const seen = new Set<number>();
    const list: number[] = [];
    const add = (a: number, b: number): void => {
      if (a === b) return;
      const key = a * count + b;
      if (seen.has(key)) return;
      seen.add(key);
      list.push(key);
    };
    if (t === EdgeType.Subclass) {
      for (let g = 0; g < genreCount; g++) {
        const p = nodes.parent[g] as number;
        if (p >= 0) {
          add(p, g);
          treeKeys.add(p * count + g);
        }
      }
    }
    for (let tries = 0; list.length < want && tries < want * 6; tries++) {
      if (t === EdgeType.ArtistGenre) {
        const a = genreCount + Math.floor(rng() * artistCount);
        const g = tries < artistCount ? (nodes.anchor[a] as number) : sameFamilyGenre(nodes.anchor[a] as number);
        add(g, a);
      } else if (t === EdgeType.ArtistInfluence) {
        const a = genreCount + Math.floor(rng() * artistCount);
        const peers = artistsByFamily[rng() < 0.8 ? (nodes.family[a] as number) : Math.floor(rng() * artistsByFamily.length)] as number[];
        if (peers.length === 0) continue;
        const [x, y] = older(a, peers[Math.floor(rng() * peers.length)] as number);
        add(x, y);
      } else {
        const a = connected[Math.floor(Math.pow(rng(), 1.4) * connected.length)] as number;
        if (t === EdgeType.Subclass || t === EdgeType.Subgenre) {
          const kids = children[a] as number[];
          if (kids.length === 0) continue;
          add(a, kids[Math.floor(rng() * kids.length)] as number);
          continue;
        }
        const b = rng() < 0.65 ? sameFamilyGenre(a) : (connected[Math.floor(rng() * connected.length)] as number);
        const [x, y] = older(a, b);
        add(x, y);
      }
    }
    const arr = Float64Array.from(list);
    arr.sort();
    keys.push(arr);
  }

  const m = keys.reduce((s, k) => s + k.length, 0);
  const edges: EdgeColumns = { pairs: new Uint32Array(m * 2), type: new Uint8Array(m), sources: new Uint8Array(m), flags: new Uint8Array(m) };
  let e = 0;
  keys.forEach((arr, t) => {
    for (const key of arr) {
      edges.pairs[2 * e] = Math.floor(key / count);
      edges.pairs[2 * e + 1] = key % count;
      edges.type[e] = t;
      edges.sources[e] = 1 + Math.floor(rng() * 3 * rng());
      edges.flags[e] = treeKeys.has(key) && t === EdgeType.Subclass ? 1 : 0;
      e++;
    }
  });
  return edges;
}

/** Placeholder names for synthetic data: stable, distinct and searchable. */
export function syntheticLabels(nodes: Pick<NodeColumns, 'kind' | 'family'>, base: Manifest): Labels {
  const n = nodes.kind.length;
  const labels: string[] = new Array<string>(n);
  const ids: string[] = new Array<string>(n);
  for (let i = 0; i < n; i++) {
    const fam = (base.families[nodes.family[i] as number]?.name ?? 'Unknown').toLowerCase();
    labels[i] = `${nodes.kind[i] === KIND_GENRE ? 'Genre' : 'Artist'} ${i} (${fam})`;
    ids[i] = `stress:${i}`;
  }
  return { ids, mbids: new Array<string | null>(n).fill(null), labels };
}
