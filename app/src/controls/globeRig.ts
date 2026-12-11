import { PerspectiveCamera, Quaternion, Raycaster, Sphere, Vector2, Vector3 } from 'three';
import { FlingDriver } from './inertia';
import type { ViewRig } from './viewRig';

export interface GlobeLimits {
  minDistance: number;
  maxDistance: number;
  maxTilt: number;
}

const IDENTITY = new Quaternion();

/**
 * Camera for a globe, in the way of Google Earth: it looks at a point on the surface from a distance, tilted
 * away from straight down, and can turn all the way round. The look-at point is the unit direction `n`; `u` is
 * the way up the screen along the surface at that point. Dragging grabs the globe (the point under the pointer
 * stays under it), zoom keeps the point under the cursor fixed, and a fly-to rises over a long trip and settles.
 */
export class GlobeRig implements ViewRig {
  readonly dragMode = 'pan' as const;
  readonly n = new Vector3(0, 0, 1);
  readonly u = new Vector3(0, 1, 0);
  distance: number;
  tilt = 0.25;
  reducedMotion = false;
  onChange: (() => void) | null = null;
  private goalDistance: number;
  private readonly flinger = new FlingDriver();
  private anchor: { dir: Vector3; ndc: Vector2 } | null = null;
  private fly: { to: Vector3; dist: number; tilt: number | null; total: number; peak: number } | null = null;
  private readonly ray = new Raycaster();
  private readonly sphere: Sphere;
  private readonly ndcTmp = new Vector2();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly hitTmp = new Vector3();
  private readonly q = new Quaternion();
  private readonly qStep = new Quaternion();

  constructor(readonly camera: PerspectiveCamera, /** Radius of the surface the camera looks at. */ readonly radius: number, readonly limits: GlobeLimits, distance: number) {
    this.sphere = new Sphere(new Vector3(), radius);
    this.distance = this.goalDistance = this.clampDistance(distance);
    this.apply();
  }

  /** The point looked at, on the surface. */
  get target(): Vector3 {
    return this.hitTmp.copy(this.n).multiplyScalar(this.radius);
  }

  get animating(): boolean {
    return this.fly !== null || this.flinger.active || Math.abs(this.distance - this.goalDistance) > this.goalDistance * 1e-4;
  }

  /** Jumps to look at `dir` (a unit direction) from `distance`, level and facing up the screen as `up` says. */
  setView(dir: Vector3, distance: number, tilt?: number, up?: Vector3): void {
    this.flinger.stop();
    this.n.copy(dir).normalize();
    if (up) this.u.copy(up);
    this.orthonormalise();
    if (tilt !== undefined) this.tilt = this.clampTilt(tilt);
    this.distance = this.goalDistance = this.clampDistance(distance);
    this.fly = null;
    this.anchor = null;
    this.apply();
  }

  /**
   * Direction of the surface point under a point of the screen (normalised device coordinates). Off the globe it
   * gives the nearest point of the horizon, so a drag that leaves the globe carries on smoothly. True when it hit.
   */
  surfaceAt(ndcX: number, ndcY: number, out: Vector3): boolean {
    this.ray.setFromCamera(this.ndcTmp.set(ndcX, ndcY), this.camera);
    const r = this.ray.ray;
    if (r.intersectSphere(this.sphere, this.hitTmp) !== null) {
      out.copy(this.hitTmp).normalize();
      return true;
    }
    const t = Math.max(-r.origin.dot(r.direction), 0);
    out.copy(r.direction).multiplyScalar(t).add(r.origin).normalize();
    return false;
  }

  pan(fromNdc: { x: number; y: number }, toNdc: { x: number; y: number }): void {
    this.surfaceAt(fromNdc.x, fromNdc.y, this.a);
    this.surfaceAt(toNdc.x, toNdc.y, this.b);
    if (this.a.angleTo(this.b) < 1e-7) return;
    this.rotateFrame(this.q.setFromUnitVectors(this.b, this.a));
    this.fly = null;
    this.apply();
  }

  zoomAt(factor: number, ndcX: number, ndcY: number): void {
    const dir = new Vector3();
    this.anchor = this.surfaceAt(ndcX, ndcY, dir) ? { dir, ndc: new Vector2(ndcX, ndcY) } : null;
    this.goalDistance = this.clampDistance(this.goalDistance / factor);
    this.fly = null;
    if (this.reducedMotion) this.update(1);
    this.onChange?.();
  }

  /** Tilt (0 is straight down) and turn about the look-at point. Turning has no limit. */
  rotate(dTilt: number, dYaw: number): void {
    this.tilt = this.clampTilt(this.tilt + dTilt);
    this.u.applyAxisAngle(this.n, dYaw);
    this.orthonormalise();
    this.apply();
  }

  fling(kind: 'pan' | 'rotate', a: number, b: number, at?: { x: number; y: number }): void {
    if (this.reducedMotion) return;
    this.flinger.start(kind, a, b, at);
    this.onChange?.();
  }

  stopFling(): void {
    this.flinger.stop();
  }

  /** Flies to look at `dir` from `distance`; over a long trip it rises first, then settles. */
  flyTo(dir: Vector3, distance: number, tilt?: number): void {
    this.flinger.stop();
    const to = dir.clone().normalize();
    const dist = this.clampDistance(distance);
    if (this.reducedMotion) {
      this.setView(to, dist, tilt);
      return;
    }
    const total = this.n.angleTo(to);
    const peak = Math.min(total * this.radius * 1.5, this.limits.maxDistance * 0.7);
    this.fly = { to, dist, tilt: tilt === undefined ? null : this.clampTilt(tilt), total, peak };
    this.anchor = null;
    this.goalDistance = dist;
    this.onChange?.();
  }

  update(dt: number): void {
    const k = this.reducedMotion ? 1 : 1 - Math.exp(-dt * 9);
    let changed = this.flinger.step(dt, this);
    const f = this.fly;
    if (f) {
      const ang = this.n.angleTo(f.to);
      this.goalDistance = ang > f.total * 0.5 ? Math.max(f.dist, f.peak) : f.dist;
      if (ang < 1e-3) {
        this.rotateFrame(this.q.setFromUnitVectors(this.n, f.to));
        if (Math.abs(this.distance - f.dist) < f.dist * 2e-3) this.fly = null;
      } else {
        this.q.setFromUnitVectors(this.n, f.to);
        this.rotateFrame(this.qStep.copy(IDENTITY).slerp(this.q, k));
      }
      if (f.tilt !== null) this.tilt += (f.tilt - this.tilt) * k;
      changed = true;
    }
    if (Math.abs(this.distance - this.goalDistance) > this.goalDistance * 1e-4) {
      this.distance *= Math.pow(this.goalDistance / this.distance, k);
      changed = true;
      this.apply();
      if (this.anchor && !this.fly && this.surfaceAt(this.anchor.ndc.x, this.anchor.ndc.y, this.b)) {
        this.rotateFrame(this.q.setFromUnitVectors(this.b, this.anchor.dir));
      }
    } else if (this.anchor) this.anchor = null;
    if (changed) this.apply();
  }

  apply(): void {
    // Zooming in lowers how far it may tilt.
    this.tilt = this.clampTilt(this.tilt);
    const st = Math.sin(this.tilt);
    const ct = Math.cos(this.tilt);
    const cam = this.camera;
    cam.position.copy(this.n).multiplyScalar(this.radius + this.distance * ct).addScaledVector(this.u, -this.distance * st);
    cam.up.copy(this.u).multiplyScalar(ct).addScaledVector(this.n, st);
    cam.lookAt(this.target);
    cam.updateMatrixWorld();
    this.onChange?.();
  }

  private rotateFrame(q: Quaternion): void {
    this.n.applyQuaternion(q);
    this.u.applyQuaternion(q);
    this.orthonormalise();
  }

  /** Keeps n a unit vector and u a unit vector along the surface, so rounding never builds up. */
  private orthonormalise(): void {
    this.n.normalize();
    this.u.addScaledVector(this.n, -this.u.dot(this.n));
    if (!(this.u.lengthSq() > 1e-12)) {
      // Lost (parallel to n, or not a number): any direction along the surface will do.
      this.u.set(0, 1, 0).addScaledVector(this.n, -this.n.y);
      if (!(this.u.lengthSq() > 1e-12)) this.u.set(1, 0, 0).addScaledVector(this.n, -this.n.x);
    }
    this.u.normalize();
  }

  private clampDistance(d: number): number {
    return Math.min(Math.max(d, this.limits.minDistance), this.limits.maxDistance);
  }

  /**
   * Tilt runs from straight down, past the horizon, as far as the camera can go without sinking into the globe
   * (right round to the far side when it is high enough), so the globe can be seen from any angle.
   */
  private clampTilt(t: number): number {
    return Math.min(Math.max(t, 0), Math.min(this.limits.maxTilt, this.outsideTilt()));
  }

  /** The largest tilt that keeps the camera outside the surface at the current distance. */
  private outsideTilt(): number {
    const R = this.radius;
    const d = this.distance;
    const c = (0.004 * R * R - d * d) / (2 * R * d);
    return Math.acos(Math.min(Math.max(c, -1), 1));
  }
}
