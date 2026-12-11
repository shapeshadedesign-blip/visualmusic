/**
 * Level of detail by zoom. Nodes are stored most notable first within each kind, so "show the top
 * share of genres" is a rank cut-off the shader can apply from the node index. Edges follow their end
 * nodes and their length on screen. All inputs are plain numbers so the curves can be tested.
 */

const clamp01 = (v: number): number => Math.min(Math.max(v, 0), 1);
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export interface Lod {
  /** Share (0..1) of genres, most notable first, that are drawn. */
  genreShare: number;
  /** Share of artists drawn. Artists are dust until close in. */
  artistShare: number;
  /** Edges shorter than this on screen, in css pixels, vanish; they would only pile up as haze. */
  minEdgePx: number;
}

/**
 * zoom is the home distance over the current distance (1 at the framed view, larger when closer),
 * count the node total (larger synthetic maps thin out earlier so they do not clump into a blob).
 */
export function lodFor(zoom: number, nodeCount: number): Lod {
  const crowd = clamp01(Math.log2(Math.max(nodeCount, 1) / 35000) / 3);
  const z = Math.max(zoom, 0.01);
  const genreShare = clamp01(0.55 + 0.45 * smooth(0.9, 3.5, z) - 0.25 * crowd * (1 - smooth(1, 6, z)));
  const artistShare = clamp01((0.18 + 0.82 * smooth(1.4, 7, z)) * (1 - 0.65 * crowd * (1 - smooth(2, 12, z))));
  const minEdgePx = 2 + 6 * crowd * (1 - smooth(1, 8, z));
  return { genreShare, artistShare, minEdgePx };
}

/** Largest number of labels to try to place at this zoom. */
export function labelBudget(zoom: number): number {
  return Math.round(Math.min(60, 6 + 7 * Math.pow(Math.max(zoom, 0.2), 0.9)));
}

/** Opacity factor of a node at rank share r (0 = most notable) for a share cut-off; the edge of the cut fades over a short band. */
export function rankFade(r: number, share: number): number {
  return 1 - smooth(share - 0.04, share + 0.01, r);
}

/**
 * The rank cut-offs must not hide a node the "Your listening" lens has marked as listened (`listened` is 0..1, see
 * `listenedAmount`): the larger of the two wins. The node and pick shaders do the same with `rankVisible`.
 */
export function rankWithListening(rankFactor: number, listened: number): number {
  return Math.max(rankFactor, clamp01(listened));
}
