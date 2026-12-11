import type { MapScene } from '../scene/mapScene';

/**
 * Scripted profiling for `?debug`, reachable as `__mv.profile` in the browser console:
 *
 *   await __mv.profile.run('pan', 8, __mv.profile.drivers.pan)
 *
 * It records, for the given number of seconds, the gaps between drawn frames, the JS time of the update and
 * render stages, GPU time per frame (where EXT_disjoint_timer_query_webgl2 exists), long tasks, JS heap growth
 * and, for hover, how long picks take. Drivers move the camera or pointer the way a person would, without
 * needing the mouse. Use a real browser window: headless or software rendering hides GPU cost.
 */

export interface ProfileResult {
  name: string;
  seconds: number;
  framesDrawn: number;
  fps: number;
  frameGapMs: { p50: number | null; p95: number | null; p99: number | null; max: number | null; over25: number };
  gpuMs: { n: number; avg: number | null; p95: number | null; max: number | null };
  jsMs: Record<string, { n: number; avg: number; p95: number | null; max: number | null }>;
  longTasksMs: number[];
  heapDeltaKB: number | null;
  rendererInfo: { geometries: number; textures: number; programs: number };
}

export type Driver = (scene: MapScene) => () => void;

const pct = (a: number[], p: number): number | null => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return +(s[Math.min(s.length - 1, Math.floor(s.length * p))] as number).toFixed(2);
};
const sum = (a: number[]): number => a.reduce((x, y) => x + y, 0);
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Each driver starts a motion and returns a function that stops it. */
export const drivers: Record<string, Driver> = {
  /** Drags the map back and forth, as a pan would. */
  pan: (scene) => {
    let on = true;
    let k = 0;
    let px = 0;
    let py = 0;
    const step = (): void => {
      if (!on) return;
      k++;
      const nx = Math.sin(k / 45) * 0.25;
      const ny = Math.cos(k / 55) * 0.2;
      if (k > 1) scene.rig.pan({ x: px, y: py }, { x: nx, y: ny });
      px = nx;
      py = ny;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return () => (on = false);
  },
  /** Wheel zoom in and out around the middle of the screen. */
  zoom: (scene) => {
    let on = true;
    let k = 0;
    const step = (): void => {
      if (!on) return;
      k++;
      scene.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: Math.sin(k / 60) * 60, clientX: innerWidth / 2 + 100, clientY: innerHeight / 2, bubbles: true, cancelable: true }));
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return () => (on = false);
  },
  /** Moves the pointer across the map so hover picks run. */
  hover: (scene) => {
    let on = true;
    let k = 0;
    const step = (): void => {
      if (!on) return;
      k++;
      const x = innerWidth / 2 + Math.sin(k / 30) * 300;
      const y = innerHeight / 2 + Math.cos(k / 37) * 200;
      scene.canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerId: 2, bubbles: true }));
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return () => (on = false);
  },
};

export function installProfiler(scene: MapScene): { run: (name: string, seconds: number, driver?: Driver) => Promise<ProfileResult>; drivers: typeof drivers } {
  const longTasks: number[] = [];
  let recording = false;
  if (typeof PerformanceObserver !== 'undefined') {
    try {
      new PerformanceObserver((list) => {
        if (recording) for (const e of list.getEntries()) longTasks.push(Math.round(e.duration));
      }).observe({ entryTypes: ['longtask'] });
    } catch {
      // Long task entries are not offered everywhere.
    }
  }
  const heap = (): number | null => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;

  async function run(name: string, seconds: number, driver?: Driver): Promise<ProfileResult> {
    const p = scene.probe;
    p.reset();
    longTasks.length = 0;
    const heap0 = heap();
    p.on = true;
    recording = true;
    const stop = driver ? driver(scene) : () => undefined;
    await wait(seconds * 1000);
    stop();
    p.on = false;
    recording = false;
    await wait(300);
    p.poll();
    const gaps = p.frameTimes.slice(1).map((t, i) => t - (p.frameTimes[i] as number));
    const jsMs: ProfileResult['jsMs'] = {};
    for (const [k, v] of p.stages) jsMs[k] = { n: v.length, avg: +(sum(v) / v.length).toFixed(3), p95: pct(v, 0.95), max: pct(v, 1) };
    const h1 = heap();
    return {
      name,
      seconds,
      framesDrawn: p.frameTimes.length,
      fps: +(p.frameTimes.length / seconds).toFixed(1),
      frameGapMs: { p50: pct(gaps, 0.5), p95: pct(gaps, 0.95), p99: pct(gaps, 0.99), max: pct(gaps, 1), over25: gaps.filter((g) => g > 25).length },
      gpuMs: { n: p.gpu.length, avg: p.gpu.length ? +(sum(p.gpu) / p.gpu.length).toFixed(2) : null, p95: pct(p.gpu, 0.95), max: pct(p.gpu, 1) },
      jsMs,
      longTasksMs: [...longTasks],
      heapDeltaKB: heap0 !== null && h1 !== null ? Math.round((h1 - heap0) / 1024) : null,
      rendererInfo: scene.renderInfo(),
    };
  }
  return { run, drivers };
}
