import { KIND_ARTIST, type Manifest, type NodeColumns } from './types';

type ZMap = Manifest['zMap'];

/** Year used for an undated genre, and for an undated artist with no usable anchor genre (bundle README, "Layout"). */
export const UNDATED_GENRE_YEAR = 1960;

/** The bundle's era axis: position 0..1 along the timeline for a year. Quadratic before preYear, linear after. */
export function yearToT(year: number, z: ZMap): number {
  const y = Math.min(Math.max(year, z.floorYear), z.postYear);
  if (y < z.preYear) {
    const u = (y - z.floorYear) / (z.preYear - z.floorYear);
    return z.preShare * u * u;
  }
  return z.preShare + (1 - z.preShare) * ((y - z.preYear) / (z.postYear - z.preYear));
}

export function tToYear(t: number, z: ZMap): number {
  const c = Math.min(Math.max(t, 0), 1);
  if (c < z.preShare) return z.floorYear + Math.sqrt(c / z.preShare) * (z.preYear - z.floorYear);
  return z.preYear + ((c - z.preShare) / (1 - z.preShare)) * (z.postYear - z.preYear);
}

/**
 * Year each node is placed at on the timeline. A dated node keeps its year; an undated genre takes 1960;
 * an undated artist takes its anchor genre's effective year (1960 when it has none). Mirrors how the
 * bundle derives z, so the scrubber and the depth axis agree.
 */
export function effectiveYears(nodes: Pick<NodeColumns, 'year' | 'kind' | 'anchor'>, noYear: number): Float32Array {
  const n = nodes.year.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const y = nodes.year[i] as number;
    if (y !== noYear) out[i] = y;
    else if (nodes.kind[i] === KIND_ARTIST) {
      const a = nodes.anchor[i] as number;
      const ay = a >= 0 ? (nodes.year[a] as number) : noYear;
      out[i] = ay !== noYear ? ay : UNDATED_GENRE_YEAR;
    } else out[i] = UNDATED_GENRE_YEAR;
  }
  return out;
}

/** Opacity factor for a node at nodeT given the scrubber at cutoffT: 1 up to the cutoff, fading to 0 over fadeT. */
export function visibility(nodeT: number, cutoffT: number, fadeT: number): number {
  if (fadeT <= 0) return nodeT <= cutoffT ? 1 : 0;
  return Math.min(Math.max(1 - (nodeT - cutoffT) / fadeT, 0), 1);
}

export interface HistogramBin {
  fromYear: number;
  toYear: number;
  count: number;
}

/** Bin edges: coarse before 1900, decades after, so every bar has a readable width on the timeline. */
export function histogramEdges(z: ZMap): number[] {
  const edges: number[] = [];
  for (const y of [z.floorYear, 1000, 1500, 1700, 1800]) if (y < z.preYear) edges.push(y);
  for (let y = z.preYear; y < z.postYear; y += 10) edges.push(y);
  edges.push(z.postYear + 1);
  return edges;
}

/** Counts nodes per bin, using each node's effective year (inclusive lower edge, exclusive upper edge). */
export function histogram(effYears: Float32Array, edges: number[]): HistogramBin[] {
  const bins: HistogramBin[] = [];
  for (let i = 0; i + 1 < edges.length; i++) bins.push({ fromYear: edges[i] as number, toYear: edges[i + 1] as number, count: 0 });
  for (let i = 0; i < effYears.length; i++) {
    const y = effYears[i] as number;
    let lo = 0;
    let hi = bins.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (y >= (bins[mid] as HistogramBin).fromYear) lo = mid;
      else hi = mid - 1;
    }
    const b = bins[lo] as HistogramBin;
    if (y >= b.fromYear && y < b.toYear) b.count++;
  }
  return bins;
}
