import type { Graph } from '../data/graph';
import { yearToT } from '../data/years';
import { rampAt, type RGB } from './color';
import { familyPalette } from './palette';
import { YOU } from './youScale';

/** A lens maps a node to a colour. Later lenses (platform categories) implement the same interface. */
export interface Lens {
  id: string;
  label: string;
  /** Called once per graph; returns the per-node colour function. */
  prepare(graph: Graph): (node: number, out: RGB) => void;
  /** Legend entries for the interface. */
  legend(graph: Graph): { label: string; colour: RGB; at?: number }[];
  /**
   * Optional: the per-node emphasis code written to the alpha byte of the colour textures (see youScale). A lens
   * without it leaves every node neutral.
   */
  prepareEmphasis?(graph: Graph): (node: number) => number;
  /** Optional line under the legend. */
  note?: string;
}

/** Colour stops by year. Most nodes are from 1950 on, so the ramp spends most of its range there. */
const ERA_YEAR_STOPS: [number, RGB][] = [
  [500, [0.42, 0.45, 1.0]], // indigo, oldest
  [1850, [0.5, 0.4, 0.95]], // violet
  [1920, [0.2, 0.82, 0.9]], // cyan
  [1960, [0.35, 0.95, 0.55]], // green
  [1985, [1.0, 0.8, 0.3]], // amber
  [2025, [1.0, 0.3, 0.5]], // rose, newest
];

/** Era colour for a position on the era axis (0..1). */
export function eraColour(t: number, zMap: Graph['manifest']['zMap']): RGB {
  return rampAt(ERA_YEAR_STOPS.map(([y, c]) => [yearToT(y, zMap), c]), t);
}

export const familyLens: Lens = {
  id: 'family',
  label: 'Genre family',
  prepare(g) {
    const pal = familyPalette(g.manifest.families);
    const fam = g.nodes.family;
    const fallback: RGB = [0.5, 0.5, 0.5];
    return (i, out) => {
      const c = pal[fam[i] as number] ?? fallback;
      out[0] = c[0];
      out[1] = c[1];
      out[2] = c[2];
    };
  },
  legend(g) {
    const pal = familyPalette(g.manifest.families);
    return g.manifest.families.map((f, i) => ({ label: f.name, colour: pal[i] as RGB }));
  },
};

export const eraLens: Lens = {
  id: 'era',
  label: 'Era',
  prepare(g) {
    const z = g.manifest.zMap;
    return (i, out) => {
      const c = eraColour(g.effT[i] as number, z);
      out[0] = c[0];
      out[1] = c[1];
      out[2] = c[2];
    };
  },
  legend(g) {
    const z = g.manifest.zMap;
    return [500, 1850, 1920, 1960, 1985, 2025].map((y) => ({ label: String(y), colour: eraColour(yearToT(y, z), z), at: yearToT(y, z) }));
  },
};

export const LENSES: Lens[] = [familyLens, eraLens];

/** Writes RGBA8 colours for every node (alpha is the emphasis code, neutral unless the lens sets it); this is the only per-node colour work, run on lens change. */
export function fillColours(lens: Lens, g: Graph, out: Uint8Array): void {
  const f = lens.prepare(g);
  const emphasis = lens.prepareEmphasis?.(g);
  const c: RGB = [0, 0, 0];
  for (let i = 0; i < g.count; i++) {
    f(i, c);
    out[4 * i] = Math.round(c[0] * 255);
    out[4 * i + 1] = Math.round(c[1] * 255);
    out[4 * i + 2] = Math.round(c[2] * 255);
    out[4 * i + 3] = emphasis ? emphasis(i) : YOU.neutral;
  }
}
