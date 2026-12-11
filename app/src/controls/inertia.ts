/**
 * Momentum for dragging the map: when a drag is let go the view keeps moving the way the pointer was going and
 * slows down under friction, so turning the globe or spinning the flat map feels like moving a weighty object.
 * Pure (no timers or DOM): the rigs step it from their own update loop.
 */

/** Fastest a fling may start (ndc per second when panning, radians per second when turning). */
const MAX_SPEED = 7;
/** How fast it slows: the speed falls to 1/e in 1/FRICTION seconds. */
export const FRICTION = 3.4;
/** Below this speed a fling has come to rest. */
const REST_SPEED = 0.03;
/** A drag that paused this long before the release does not fling. */
const STALE_MS = 90;
/** Samples older than this do not count towards the release speed. */
const WINDOW_MS = 110;

/** Release velocity of a pointer from its recent movement. */
export class VelocityTracker {
  private samples: { t: number; x: number; y: number }[] = [];

  reset(): void {
    this.samples.length = 0;
  }

  add(t: number, x: number, y: number): void {
    this.samples.push({ t, x, y });
    while (this.samples.length > 1 && t - (this.samples[0] as { t: number }).t > WINDOW_MS) this.samples.shift();
  }

  /** Units per second, or null when the pointer was not moving at `now` (paused, or too few samples). */
  velocity(now: number): { x: number; y: number } | null {
    const last = this.samples[this.samples.length - 1];
    const first = this.samples[0];
    if (!last || !first || now - last.t > STALE_MS) return null;
    const dt = (last.t - first.t) / 1000;
    if (dt < 0.012) return null;
    return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
  }
}

export type FlingKind = 'pan' | 'rotate';

interface Movable {
  pan(from: { x: number; y: number }, to: { x: number; y: number }): void;
  rotate(dTilt: number, dYaw: number): void;
  tilt: number;
}

/**
 * One fling in progress. For a 'pan' the two speeds are ndc per second, carried on from the point `at` where the
 * pointer let go; for a 'rotate' they are tilt and turn in radians per second.
 */
export class FlingDriver {
  private a = 0;
  private b = 0;
  private kind: FlingKind = 'pan';
  private at = { x: 0, y: 0 };
  private on = false;

  get active(): boolean {
    return this.on;
  }

  start(kind: FlingKind, a: number, b: number, at?: { x: number; y: number }): void {
    const speed = Math.hypot(a, b);
    if (!Number.isFinite(speed) || speed < REST_SPEED * 4) {
      this.on = false;
      return;
    }
    const k = speed > MAX_SPEED ? MAX_SPEED / speed : 1;
    this.kind = kind;
    this.a = a * k;
    this.b = b * k;
    if (at) this.at = { x: at.x, y: at.y };
    this.on = true;
  }

  stop(): void {
    this.on = false;
  }

  /** Moves the rig for `dt` seconds and slows. True when it moved. */
  step(dt: number, rig: Movable): boolean {
    if (!this.on) return false;
    const t = Math.max(dt, 0);
    // The distance covered while slowing, worked out exactly, so a slow frame covers what the frames it missed would have.
    const reach = (1 - Math.exp(-FRICTION * t)) / FRICTION;
    const da = this.a * reach;
    const db = this.b * reach;
    if (this.kind === 'pan') {
      rig.pan(this.at, { x: this.at.x + da, y: this.at.y + db });
    } else {
      const before = rig.tilt;
      rig.rotate(da, db);
      // Run into the top-down view or the horizon: the tilt stops there, the turn carries on.
      if (rig.tilt === before && da !== 0) this.a = 0;
    }
    const slow = Math.exp(-FRICTION * t);
    this.a *= slow;
    this.b *= slow;
    if (Math.hypot(this.a, this.b) < REST_SPEED) this.on = false;
    return true;
  }
}
