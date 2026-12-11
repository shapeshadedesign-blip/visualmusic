/**
 * Optional timing collector for the scene (enabled by `?debug`, see profile.ts). When off, every call is a
 * single boolean test. GPU time comes from EXT_disjoint_timer_query_webgl2 where the browser offers it.
 */
export class Probe {
  on = false;
  readonly stages = new Map<string, number[]>();
  readonly gpu: number[] = [];
  /** Timestamps (ms) of frames drawn while recording. */
  readonly frameTimes: number[] = [];
  private readonly gl: WebGL2RenderingContext;
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private readonly pending: WebGLQuery[] = [];

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }

  get gpuTimers(): boolean {
    return this.ext !== null;
  }

  reset(): void {
    this.stages.clear();
    this.gpu.length = 0;
    this.frameTimes.length = 0;
  }

  start(): number {
    return this.on ? performance.now() : 0;
  }

  end(name: string, t0: number): void {
    if (!this.on) return;
    let a = this.stages.get(name);
    if (!a) this.stages.set(name, (a = []));
    a.push(performance.now() - t0);
  }

  frame(now: number): void {
    if (this.on) this.frameTimes.push(now);
  }

  gpuBegin(): WebGLQuery | null {
    if (!this.on || !this.ext) return null;
    const q = this.gl.createQuery();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    return q;
  }

  gpuEnd(q: WebGLQuery | null): void {
    if (!q || !this.ext) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(q);
  }

  /** Collects finished GPU timings; call once per frame and again after recording stops. */
  poll(): void {
    const { gl, ext } = this;
    if (!ext) return;
    while (this.pending.length) {
      const q = this.pending[0] as WebGLQuery;
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) this.gpu.push((gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6);
      gl.deleteQuery(q);
      this.pending.shift();
    }
  }
}
