import { KIND_ARTIST, type Manifest } from '../data/types';
import { normaliseName } from './normalize';

/**
 * The artist name index in a form that can be posted to a worker: one row per distinct normalised name.
 * `nodes[i]` is the artist taken for `keys[i]`; `candidates[i]` says how many bundle artists share that key.
 */
export interface MatcherData {
  bundleKey: string;
  keys: string[];
  nodes: Int32Array;
  candidates: Uint8Array;
  /** Alternative names (see aliases.ts): `aliasNodes[i]` is the artist for `aliasKeys[i]`. Used only when a name has no primary match. */
  aliasKeys?: string[];
  aliasNodes?: Int32Array;
}

/** Fingerprint of the bundle node indices belong to: the manifest's own file checksums plus the node counts. */
export function bundleKeyOf(manifest: Manifest): string {
  const files = manifest.files.map((f) => `${f.name}:${f.sha256}`).sort();
  const c = manifest.counts;
  return `${files.join('|')}|n${c.nodes}a${c.artists}`;
}

export interface MatcherSource {
  manifest: Manifest;
  nodes: { kind: ArrayLike<number>; degree: ArrayLike<number> };
}

/**
 * Builds the index from the artist nodes and their names (labels.json, in node order).
 * When several artists share a normalised name, the one with the most connections is taken (ties: the lower node
 * index, which is the more notable); the key is then reported as ambiguous.
 */
export function buildMatcherData(graph: MatcherSource, labels: readonly string[]): MatcherData {
  const best = new Map<string, { node: number; degree: number; n: number }>();
  const kind = graph.nodes.kind;
  const degree = graph.nodes.degree;
  for (let i = 0; i < kind.length; i++) {
    if (kind[i] !== KIND_ARTIST) continue;
    const key = normaliseName(labels[i] ?? '');
    if (key === '') continue;
    const d = degree[i] as number;
    const cur = best.get(key);
    if (!cur) best.set(key, { node: i, degree: d, n: 1 });
    else {
      cur.n++;
      if (d > cur.degree) {
        cur.node = i;
        cur.degree = d;
      }
    }
  }
  const keys = [...best.keys()];
  const nodes = new Int32Array(keys.length);
  const candidates = new Uint8Array(keys.length);
  keys.forEach((k, j) => {
    const e = best.get(k) as { node: number; n: number };
    nodes[j] = e.node;
    candidates[j] = Math.min(e.n, 255);
  });
  return { bundleKey: bundleKeyOf(graph.manifest), keys, nodes, candidates };
}

export interface MatchResult {
  node: number;
  ambiguous: boolean;
  /** True when the name matched an alternative name and not the artist's name in the bundle. */
  viaAlias?: boolean;
}

/** The matcher data with an alias table added. An alias that equals a primary key is dropped: a name on the map always wins. */
export function withAliases(data: MatcherData, table: { keys: readonly string[]; nodes: ArrayLike<number> }): MatcherData {
  const primary = new Set(data.keys);
  const keys: string[] = [];
  const nodes: number[] = [];
  table.keys.forEach((k, i) => {
    if (primary.has(k)) return;
    keys.push(k);
    nodes.push(table.nodes[i] as number);
  });
  return { ...data, aliasKeys: keys, aliasNodes: Int32Array.from(nodes) };
}

export class ArtistMatcher {
  private readonly slot = new Map<string, number>();
  private readonly aliasSlot = new Map<string, number>();

  constructor(readonly data: MatcherData) {
    data.keys.forEach((k, i) => this.slot.set(k, i));
    data.aliasKeys?.forEach((k, i) => {
      if (!this.slot.has(k)) this.aliasSlot.set(k, i);
    });
  }

  /** The artist node for an already normalised key, or null. Exact match only: no fuzzy matching. Alternative names are tried only after the primary names. */
  lookupKey(key: string): MatchResult | null {
    const i = this.slot.get(key);
    if (i !== undefined) return { node: this.data.nodes[i] as number, ambiguous: (this.data.candidates[i] as number) > 1 };
    const a = this.aliasSlot.get(key);
    if (a === undefined) return null;
    return { node: (this.data.aliasNodes as Int32Array)[a] as number, ambiguous: false, viaAlias: true };
  }

  match(name: string): MatchResult | null {
    return this.lookupKey(normaliseName(name));
  }
}
