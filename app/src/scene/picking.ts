import { NearestFilter, Scene, UnsignedByteType, Vector2, WebGLRenderTarget, Color, type IUniform, type Mesh, type PerspectiveCamera, type WebGLRenderer } from 'three';

/**
 * Uniforms only the pick program uses. The pick view is one pixel of the real view blown up to the whole
 * target, so its pixel scale differs from the screen's; keeping these apart from the shared uniforms means a
 * pick can never leave the main pass with the wrong scale (which draws every sprite screen-sized).
 */
export interface PickUniforms {
  uPxRatio: IUniform<number>;
  uViewport: IUniform<Vector2>;
  uPxToNdc: IUniform<Vector2>;
}

export function createPickUniforms(): PickUniforms {
  return { uPxRatio: { value: 1 }, uViewport: { value: new Vector2(1, 1) }, uPxToNdc: { value: new Vector2(2, 2) } };
}

/**
 * GPU picking: the nodes are drawn as ids into a 1x1 target through a one pixel view of the camera
 * (so the cost does not depend on the viewport), then that pixel is read back asynchronously through a
 * pixel buffer and fence, never with a blocking read.
 */
export class Picker {
  private readonly target = new WebGLRenderTarget(1, 1, { type: UnsignedByteType, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: true });
  private readonly scene = new Scene();
  private readonly buffer = new Uint8Array(4);
  private readonly clear = new Color();
  private busy = false;

  constructor(pickMesh: Mesh, readonly uniforms: PickUniforms) {
    this.scene.add(pickMesh);
  }

  get inFlight(): boolean {
    return this.busy;
  }

  /** Sets the pixel scale of the full view (device pixels) the pick view is cut from. */
  setView(ratio: number, w: number, h: number): void {
    this.uniforms.uPxRatio.value = ratio;
    this.uniforms.uViewport.value.set(w, h);
  }

  /** Node index under the device pixel (x, y from the top left), or -1. Resolves null if a pick is already running. */
  async pick(renderer: WebGLRenderer, camera: PerspectiveCamera, x: number, y: number, fullW: number, fullH: number): Promise<number | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      const alpha = renderer.getClearAlpha();
      renderer.getClearColor(this.clear);
      const prev = renderer.getRenderTarget();
      renderer.setClearColor(0x000000, 0);
      camera.setViewOffset(fullW, fullH, Math.floor(x), Math.floor(y), 1, 1);
      renderer.setRenderTarget(this.target);
      renderer.clear();
      renderer.render(this.scene, camera);
      camera.clearViewOffset();
      renderer.setRenderTarget(prev);
      renderer.setClearColor(this.clear, alpha);
      await renderer.readRenderTargetPixelsAsync(this.target, 0, 0, 1, 1, this.buffer);
      const id = (this.buffer[0] as number) + (this.buffer[1] as number) * 256 + (this.buffer[2] as number) * 65536;
      return id - 1;
    } finally {
      this.busy = false;
    }
  }
}
