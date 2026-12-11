import { Vector2, Vector4, type IUniform, type Texture } from 'three';
import { EdgeType } from '../data/types';

/** Era depth is stretched this much for display. */
export const Z_SCALE = 2.5;

export interface Shared {
  uPos: IUniform<Texture | null>;
  uMeta: IUniform<Texture | null>;
  uColA: IUniform<Texture | null>;
  uColB: IUniform<Texture | null>;
  uState: IUniform<Texture | null>;
  uTexW: IUniform<number>;
  uCutoffT: IUniform<number>;
  uFadeT: IUniform<number>;
  uMix: IUniform<number>;
  uHideIsland: IUniform<number>;
  uPxRatio: IUniform<number>;
  uViewport: IUniform<Vector2>;
  uProjY: IUniform<number>;
  uZScale: IUniform<number>;
  uPxToNdc: IUniform<Vector2>;
  uHover: IUniform<number>;
  uHasSel: IUniform<number>;
  uDim: IUniform<number>;
  uDimEdges: IUniform<number>;
  uMono: IUniform<number>;
  uTime: IUniform<number>;
  uPulse: IUniform<number>;
  uArtistInf: IUniform<number>;
  uEdgeGain: IUniform<number>;
  uNodeGain: IUniform<number>;
  uDust: IUniform<number>;
  uSelGain: IUniform<number>;
  uEdgeDensity: IUniform<number>;
  uTypeStyle: IUniform<Vector4[]>;
  uTypeOn: IUniform<number[]>;
  uNodeCount: IUniform<number>;
  uGenreCount: IUniform<number>;
  uGenreShare: IUniform<number>;
  uArtistShare: IUniform<number>;
  uMinEdgePx: IUniform<number>;
  /** 1 when the nodes are laid on a globe, 0 for the flat map. */
  uGlobe: IUniform<number>;
  /** Radius of the globe's dark body, for hiding what is behind it. */
  uBodyR: IUniform<number>;
  /** How high edges arch over the globe, as a share of their length. */
  uArch: IUniform<number>;
  /** Css pixels per map unit at the camera target; edge length on screen is a map length times this. */
  uPxPerUnit: IUniform<number>;
}

/** Uniform objects shared by every material, so one write updates node, edge and pick programs together. */
export function createShared(): Shared {
  return {
    uPos: { value: null }, uMeta: { value: null }, uColA: { value: null }, uColB: { value: null }, uState: { value: null },
    uTexW: { value: 1024 },
    uCutoffT: { value: 1 },
    uFadeT: { value: 0.012 },
    uMix: { value: 1 },
    uHideIsland: { value: 1 },
    uPxRatio: { value: 1 },
    uViewport: { value: new Vector2(1, 1) },
    uProjY: { value: 1 },
    // Positions in the node texture already carry the era height, so nothing is stretched in the shader.
    uZScale: { value: 1 },
    uPxToNdc: { value: new Vector2(1, 1) },
    uHover: { value: -1 },
    uHasSel: { value: 0 },
    uDim: { value: 0.12 },
    uDimEdges: { value: 0.2 },
    uMono: { value: 0 },
    uTime: { value: 0 },
    uPulse: { value: 1 },
    uArtistInf: { value: 0 },
    uEdgeGain: { value: 1 },
    uNodeGain: { value: 1 },
    uDust: { value: 1 },
    uSelGain: { value: 1 },
    uEdgeDensity: { value: 1 },
    uTypeStyle: { value: EDGE_STYLE.map((s) => new Vector4(...s)) },
    uTypeOn: { value: new Array<number>(8).fill(1) },
    uNodeCount: { value: 1 },
    uGenreCount: { value: 1 },
    uGenreShare: { value: 1 },
    uArtistShare: { value: 1 },
    uMinEdgePx: { value: 2 },
    uGlobe: { value: 0 },
    uBodyR: { value: 1 },
    uArch: { value: 0.14 },
    uPxPerUnit: { value: 1 },
  };
}

/**
 * Per edge type: curvature (signed, as a share of length; the sign gives descent and fusion opposite
 * bends), base alpha, dash count (0 = solid) and how far the middle whitens. Hierarchy is dim and
 * nearly straight; cross-links are brighter arcs, each with its own look.
 */
export const EDGE_STYLE: [number, number, number, number][] = [
  [0.1, 0.035, 0, 0], // subclass
  [-0.1, 0.035, 0, 0], // subgenre
  [0.3, 0.09, 0, 0.15], // stylistic origin: warm arc to the left
  [-0.3, 0.09, 0, 0.0], // derivative: arc to the right
  [0.5, 0.14, 0, 0.55], // fusion: wide, whitening in the middle where two parents meet
  [-0.18, 0.11, 9, 0.1], // genre influence: dashed
  [0.14, 0.1, 0, 0], // artist influence
  [0.08, 0.4, 0, 0], // artist to genre (selection only)
];

export const EDGE_TYPE_NAMES: Record<number, string> = {
  [EdgeType.Subclass]: 'Subclass',
  [EdgeType.Subgenre]: 'Subgenre',
  [EdgeType.StylisticOrigin]: 'Stylistic origin',
  [EdgeType.Derivative]: 'Derivative',
  [EdgeType.Fusion]: 'Fusion',
  [EdgeType.GenreInfluence]: 'Genre influence',
  [EdgeType.ArtistInfluence]: 'Artist influence',
  [EdgeType.ArtistGenre]: 'Artist to genre',
};
