import { AdditiveBlending, BufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, type IUniform } from 'three';
import { NODE_FRAG, NODE_VERT, PICK_FRAG, PICK_VERT } from '../shaders/node';
import type { PickUniforms } from './picking';
import type { Shared } from './uniforms';

function quad(count: number): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = count;
  return g;
}

function pick(shared: Shared, keys: (keyof Shared)[]): Record<string, IUniform> {
  const out: Record<string, IUniform> = {};
  for (const k of keys) out[k] = shared[k] as IUniform;
  return out;
}

const DATA_KEYS: (keyof Shared)[] = ['uPos', 'uMeta', 'uColA', 'uColB', 'uState', 'uTexW', 'uCutoffT', 'uFadeT', 'uMix', 'uHideIsland', 'uProjY', 'uZScale', 'uNodeCount', 'uGenreCount', 'uGenreShare', 'uArtistShare', 'uGlobe', 'uBodyR'];
/** Screen scale uniforms: shared with the edges, and replaced by the picker's own for the id pass. */
const SCREEN_KEYS: (keyof Shared)[] = ['uPxRatio', 'uViewport', 'uPxToNdc'];

/** All nodes in one instanced draw call: a quad per node, placed and coloured from the node textures. */
export function createNodeMesh(shared: Shared, count: number): Mesh {
  const material = new ShaderMaterial({
    vertexShader: NODE_VERT,
    fragmentShader: NODE_FRAG,
    uniforms: pick(shared, [...DATA_KEYS, ...SCREEN_KEYS, 'uHover', 'uHasSel', 'uDim', 'uMono', 'uNodeGain', 'uDust', 'uSelGain']),
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  const mesh = new Mesh(quad(count), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}

/** The same quads rendered as node ids for picking (one pixel under the cursor is read back). */
export function createPickMesh(shared: Shared, own: PickUniforms, count: number): Mesh {
  const material = new ShaderMaterial({
    vertexShader: PICK_VERT,
    fragmentShader: PICK_FRAG,
    uniforms: { ...pick(shared, DATA_KEYS), ...own },
    depthTest: true,
    depthWrite: true,
  });
  const mesh = new Mesh(quad(count), material);
  mesh.frustumCulled = false;
  return mesh;
}
