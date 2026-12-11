import { DataTexture, FloatType, NearestFilter, RGBAFormat, RedFormat, UnsignedByteType } from 'three';
import type { Graph } from '../data/graph';
import { NODE_FLAG_ISLAND } from '../data/types';

export const TEX_W = 1024;

/** The per-node data the shaders read by index. Colours and highlight state are rewritten on demand. */
export class NodeTextures {
  readonly width = TEX_W;
  readonly height: number;
  readonly pos: DataTexture;
  readonly meta: DataTexture;
  readonly colA: DataTexture;
  readonly colB: DataTexture;
  readonly state: DataTexture;
  readonly colAData: Uint8Array;
  readonly colBData: Uint8Array;
  readonly stateData: Uint8Array;

  constructor(g: Graph) {
    this.height = Math.max(1, Math.ceil(g.count / TEX_W));
    const texels = TEX_W * this.height;
    const pos = new Float32Array(texels * 4);
    const meta = new Float32Array(texels * 4);
    const n = g.nodes;
    for (let i = 0; i < g.count; i++) {
      pos[4 * i] = n.x[i] as number;
      pos[4 * i + 1] = n.y[i] as number;
      pos[4 * i + 2] = n.z[i] as number;
      pos[4 * i + 3] = n.size[i] as number;
      meta[4 * i] = g.effT[i] as number;
      meta[4 * i + 1] = n.kind[i] as number;
      meta[4 * i + 2] = n.yearKind[i] as number;
      meta[4 * i + 3] = ((n.flags[i] as number) & NODE_FLAG_ISLAND) !== 0 ? 1 : 0;
    }
    this.pos = this.float(pos);
    this.meta = this.float(meta);
    this.colAData = new Uint8Array(texels * 4);
    this.colBData = new Uint8Array(texels * 4);
    this.stateData = new Uint8Array(texels);
    this.colA = this.bytes(this.colAData, RGBAFormat);
    this.colB = this.bytes(this.colBData, RGBAFormat);
    this.state = this.bytes(this.stateData, RedFormat);
  }

  private float(data: Float32Array): DataTexture {
    const t = new DataTexture(data, this.width, this.height, RGBAFormat, FloatType);
    t.minFilter = t.magFilter = NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  }

  private bytes(data: Uint8Array, format: typeof RGBAFormat | typeof RedFormat): DataTexture {
    const t = new DataTexture(data, this.width, this.height, format, UnsignedByteType);
    t.minFilter = t.magFilter = NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  }
}
