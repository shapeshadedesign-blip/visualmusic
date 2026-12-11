import {
  BufferAttribute, BufferGeometry, HalfFloatType, LinearFilter, Mesh, OrthographicCamera, Scene, ShaderMaterial,
  Vector2, WebGLRenderTarget, type Camera, type WebGLRenderer,
} from 'three';
import { BLUR_FRAG, COMPOSITE_FRAG, FULLSCREEN_VERT, PREFILTER_FRAG } from '../shaders/post';

function target(w: number, h: number, samples = 0): WebGLRenderTarget {
  return new WebGLRenderTarget(Math.max(1, w), Math.max(1, h), { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, samples });
}

export interface PostOptions {
  /** Share (0..1] of the scene target that is drawn into; the rest of the target is left unused. */
  scale: number;
  /** 2: bloom at half and quarter resolution, 1: quarter resolution only, 0: none. */
  bloomLevel: 0 | 1 | 2;
  strength: number;
}

/**
 * Final composite with a soft tone curve (so dense additive regions saturate gently instead of clipping to white),
 * plus bloom at half and quarter resolution: bright parts are downsampled, blurred and added back.
 * The scene itself renders to a multisampled half-float target; when the render scale drops it draws into the
 * lower left part of that target, so changing scale never reallocates anything.
 */
export class Bloom {
  private scene: WebGLRenderTarget;
  private half: [WebGLRenderTarget, WebGLRenderTarget];
  private quarter: [WebGLRenderTarget, WebGLRenderTarget];
  private samples: number;
  private w: number;
  private h: number;
  private readonly quadScene = new Scene();
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: Mesh;
  private readonly prefilter: ShaderMaterial;
  private readonly blur: ShaderMaterial;
  private readonly composite: ShaderMaterial;
  private readonly uvScale = new Vector2(1, 1);

  constructor(w: number, h: number, samples = 4) {
    this.w = w;
    this.h = h;
    this.samples = samples;
    this.scene = target(w, h, samples);
    this.half = [target(w >> 1, h >> 1), target(w >> 1, h >> 1)];
    this.quarter = [target(w >> 2, h >> 2), target(w >> 2, h >> 2)];
    const geom = new BufferGeometry();
    geom.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const mat = (frag: string, uniforms: ShaderMaterial['uniforms']): ShaderMaterial =>
      new ShaderMaterial({ vertexShader: FULLSCREEN_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    this.prefilter = mat(PREFILTER_FRAG, { tSrc: { value: null }, uThreshold: { value: 0.35 }, uUvScale: { value: this.uvScale } });
    this.blur = mat(BLUR_FRAG, { tSrc: { value: null }, uStep: { value: new Vector2() } });
    this.composite = mat(COMPOSITE_FRAG, {
      tScene: { value: null }, tBloomA: { value: null }, tBloomB: { value: null }, uStrength: { value: 1 }, uBloomA: { value: 1 }, uUvScale: { value: this.uvScale },
    });
    this.quad = new Mesh(geom, this.prefilter);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  /** Allocated size in pixels of the scene target. */
  get width(): number {
    return this.w;
  }

  get height(): number {
    return this.h;
  }

  setSize(w: number, h: number): void {
    this.w = w;
    this.h = h;
    this.scene.setSize(w, h);
    this.half.forEach((t) => t.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1)));
    this.quarter.forEach((t) => t.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2)));
  }

  /** Multisampling of the scene target; reallocates it when the value changes. */
  setSamples(samples: number): void {
    if (samples === this.samples) return;
    this.samples = samples;
    this.scene.dispose();
    this.scene = target(this.w, this.h, samples);
  }

  render(renderer: WebGLRenderer, scene: Scene, camera: Camera, o: PostOptions): void {
    const s = Math.min(Math.max(o.scale, 0.25), 1);
    this.scene.viewport.set(0, 0, Math.max(1, Math.round(this.w * s)), Math.max(1, Math.round(this.h * s)));
    this.uvScale.set(this.scene.viewport.z / this.w, this.scene.viewport.w / this.h);
    renderer.setRenderTarget(this.scene);
    renderer.clear();
    renderer.render(scene, camera);

    const bloom = o.bloomLevel > 0 && o.strength > 0;
    if (bloom) {
      if (o.bloomLevel === 2) {
        this.pass(renderer, this.prefilter, { tSrc: this.scene.texture }, this.half[0], this.uvScale);
        this.blurPair(renderer, this.half);
        this.pass(renderer, this.prefilter, { tSrc: this.half[0].texture }, this.quarter[0], null);
      } else {
        this.pass(renderer, this.prefilter, { tSrc: this.scene.texture }, this.quarter[0], this.uvScale);
      }
      this.blurPair(renderer, this.quarter);
    }
    const u = this.composite.uniforms;
    (u.uBloomA as { value: number }).value = bloom && o.bloomLevel === 2 ? 1 : 0;
    this.pass(renderer, this.composite, {
      tScene: this.scene.texture, tBloomA: this.half[0].texture, tBloomB: this.quarter[0].texture, uStrength: bloom ? o.strength : 0,
    }, null, this.uvScale);
  }

  private blurPair(renderer: WebGLRenderer, pair: [WebGLRenderTarget, WebGLRenderTarget]): void {
    const [a, b] = pair;
    const step = this.blur.uniforms.uStep?.value as Vector2;
    step.set(1 / a.width, 0);
    this.pass(renderer, this.blur, { tSrc: a.texture }, b, null);
    step.set(0, 1 / a.height);
    this.pass(renderer, this.blur, { tSrc: b.texture }, a, null);
  }

  /** uv is the scale applied when sampling the scene target; the pre-filter of a bloom target reads it whole (null). */
  private pass(renderer: WebGLRenderer, mat: ShaderMaterial, uniforms: Record<string, unknown>, out: WebGLRenderTarget | null, uv: Vector2 | null): void {
    for (const k in uniforms) (mat.uniforms[k] as { value: unknown }).value = uniforms[k];
    if (mat === this.prefilter) (mat.uniforms.uUvScale as { value: Vector2 }).value = uv ?? NO_SCALE;
    this.quad.material = mat;
    renderer.setRenderTarget(out);
    renderer.render(this.quadScene, this.quadCamera);
  }

  dispose(): void {
    [this.scene, ...this.half, ...this.quarter].forEach((t) => t.dispose());
  }
}

const NO_SCALE = new Vector2(1, 1);
