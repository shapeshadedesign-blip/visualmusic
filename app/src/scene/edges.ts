import { AdditiveBlending, BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, LineSegments, ShaderMaterial, type IUniform } from 'three';
import type { Graph } from '../data/graph';
import { SELECTION_EDGE_CAP } from '../data/selection';
import { EdgeType } from '../data/types';
import { EDGE_FRAG, EDGE_VERT } from '../shaders/edge';
import type { Shared } from './uniforms';

/** Drawn edge count of the real bundle; larger graphs get proportionally dimmer edges. */
const REFERENCE_EDGES = 25000;

const KEYS: (keyof Shared)[] = [
  'uPos', 'uMeta', 'uColA', 'uColB', 'uTexW', 'uCutoffT', 'uFadeT', 'uMix', 'uHideIsland', 'uPxRatio', 'uViewport', 'uZScale',
  'uTypeStyle', 'uTypeOn', 'uArtistInf', 'uEdgeGain', 'uEdgeDensity', 'uSelGain', 'uDimEdges', 'uHasSel', 'uMono', 'uTime', 'uPulse',
  'uNodeCount', 'uGenreCount', 'uGenreShare', 'uArtistShare', 'uPxPerUnit', 'uMinEdgePx', 'uGlobe', 'uBodyR', 'uArch',
];

/** Map length (units) below which a curve is nearly straight, so a few segments draw it as well as many. */
const SHORT_EDGE = 90;
const SHORT_SEGMENTS = 4;
const LONG_SEGMENTS = 12;

/** A polyline template with `segments` segments; vertex x holds the curve parameter t. */
function curveTemplate(segments: number): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  const pos = new Float32Array((segments + 1) * 3);
  for (let i = 0; i <= segments; i++) pos[3 * i] = i / segments;
  const idx = new Uint16Array(segments * 2);
  for (let i = 0; i < segments; i++) {
    idx[2 * i] = i;
    idx[2 * i + 1] = i + 1;
  }
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(new BufferAttribute(idx, 1));
  return g;
}

function material(shared: Shared, selected: boolean): ShaderMaterial {
  const uniforms: Record<string, IUniform> = {};
  for (const k of KEYS) uniforms[k] = shared[k] as IUniform;
  return new ShaderMaterial({
    vertexShader: EDGE_VERT,
    fragmentShader: EDGE_FRAG,
    uniforms,
    defines: selected ? { SELECTED: 1 } : {},
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: AdditiveBlending,
  });
}

function setEdges(geom: InstancedBufferGeometry, ids: ArrayLike<number>, g: Graph): void {
  const data = new Float32Array(ids.length * 4);
  for (let k = 0; k < ids.length; k++) {
    const e = ids[k] as number;
    data[4 * k] = g.edges.pairs[2 * e] as number;
    data[4 * k + 1] = g.edges.pairs[2 * e + 1] as number;
    data[4 * k + 2] = g.edges.type[e] as number;
  }
  geom.setAttribute('aEdge', new InstancedBufferAttribute(data, 4));
  geom.instanceCount = ids.length;
}

/**
 * The always-drawn edge layer: every type except artist to genre (those appear only for a selection,
 * since they would bury the map). Two instanced draw calls: short edges as 4-segment curves, long ones as 12,
 * split by their map length at load, so most of the 25,000 curves are cheap.
 */
export function createBaseEdges(shared: Shared, g: Graph): LineSegments[] {
  const shortIds: number[] = [];
  const longIds: number[] = [];
  const x = g.nodes.x;
  const y = g.nodes.y;
  for (let e = 0; e < g.edgeCount; e++) {
    if ((g.edges.type[e] as number) === EdgeType.ArtistGenre) continue;
    const a = g.edges.pairs[2 * e] as number;
    const b = g.edges.pairs[2 * e + 1] as number;
    const len = Math.hypot((x[a] as number) - (x[b] as number), (y[a] as number) - (y[b] as number));
    (len < SHORT_EDGE ? shortIds : longIds).push(e);
  }
  shared.uEdgeDensity.value = Math.min(1, Math.sqrt(REFERENCE_EDGES / Math.max(shortIds.length + longIds.length, 1)));
  const mat = material(shared, false);
  return [
    layer(curveTemplate(SHORT_SEGMENTS), shortIds, g, mat),
    layer(curveTemplate(LONG_SEGMENTS), longIds, g, mat),
  ];
}

function layer(geom: InstancedBufferGeometry, ids: number[], g: Graph, mat: ShaderMaterial): LineSegments {
  setEdges(geom, ids, g);
  const mesh = new LineSegments(geom, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

/** Edges touching the selection, drawn brighter with travelling pulses. Writes into one fixed buffer, sized for the most edges ever drawn. */
export class SelectionEdges {
  readonly mesh: LineSegments;
  private readonly data: Float32Array;
  private readonly attr: InstancedBufferAttribute;

  constructor(private readonly shared: Shared, private readonly g: Graph) {
    this.data = new Float32Array(SELECTION_EDGE_CAP * 4);
    this.attr = new InstancedBufferAttribute(this.data, 4);
    this.attr.setUsage(DynamicDrawUsage);
    const geom = curveTemplate(28);
    geom.setAttribute('aEdge', this.attr);
    geom.instanceCount = 0;
    this.mesh = new LineSegments(geom, material(shared, true));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
  }

  /** Draws these edges (at most SELECTION_EDGE_CAP; see selectionEdges), or nothing for an empty list. */
  set(edges: readonly number[]): void {
    const geom = this.mesh.geometry as InstancedBufferGeometry;
    const n = Math.min(edges.length, SELECTION_EDGE_CAP);
    if (n === 0) {
      this.mesh.visible = false;
      return;
    }
    for (let k = 0; k < n; k++) {
      const e = edges[k] as number;
      const o = 4 * k;
      this.data[o] = this.g.edges.pairs[2 * e] as number;
      this.data[o + 1] = this.g.edges.pairs[2 * e + 1] as number;
      this.data[o + 2] = this.g.edges.type[e] as number;
    }
    this.attr.needsUpdate = true;
    geom.instanceCount = n;
    this.shared.uSelGain.value = Math.min(1, Math.max(0.04, Math.pow(60 / n, 0.7)));
    this.mesh.visible = true;
  }
}
