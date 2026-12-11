import { PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from 'three';

export interface RigLimits {
  minDistance: number;
  maxDistance: number;
  maxTilt: number;
  maxYaw: number;
}

const GROUND = new Plane(new Vector3(0, 0, 1), 0);

/**
 * Where to put the ground target so that a point lifted to `height` above the ground (the era axis lifts nodes by
 * z times Z_SCALE) sits on the view axis, at the middle of the view. Aiming at the node's own x and y instead leaves
 * a late-era node far above the middle of the screen, and off it altogether at close range.
 */
export function targetBelow(x: number, y: number, height: number, tilt: number, yaw: number): { x: number; y: number } {
  const shift = height * Math.tan(tilt);
  return { x: x - shift * Math.sin(yaw), y: y + shift * Math.cos(yaw) };
}

/**
 * Camera state for a map viewed mostly from above: a target on the ground plane, a distance, and a
 * limited tilt and yaw. Zoom eases towards its goal and keeps the point under the cursor fixed.
 */
export class CameraRig {
  readonly target = new Vector3();
  distance = 3000;
  tilt = 0.22;
  yaw = 0;
  private goalDistance = 3000;
  private anchor: { world: Vector3; ndc: Vector2 } | null = null;
  private fly: { to: Vector3; dist: number } | null = null;
  private readonly ray = new Raycaster();
  private readonly tmp = new Vector3();
  private readonly panA = new Vector3();
  private readonly panB = new Vector3();
  reducedMotion = false;
  /** Called whenever the view or its goal changes, so the scene can draw and the labels can follow. */
  onChange: (() => void) | null = null;
  private readonly ndcTmp = new Vector2();

  constructor(readonly camera: PerspectiveCamera, readonly limits: RigLimits) {
    this.apply();
  }

  setView(x: number, y: number, distance: number): void {
    this.target.set(x, y, 0);
    this.distance = this.goalDistance = this.clampDistance(distance);
    this.fly = null;
    this.apply();
  }

  /** True while an ease towards a goal distance or a fly-to is still running. */
  get animating(): boolean {
    return this.fly !== null || Math.abs(this.distance - this.goalDistance) > this.goalDistance * 1e-4;
  }

  /** World position on the ground plane under a point given in normalised device coordinates. */
  groundAt(ndcX: number, ndcY: number, out: Vector3): boolean {
    this.ray.setFromCamera(this.ndcTmp.set(ndcX, ndcY), this.camera);
    return this.ray.ray.intersectPlane(GROUND, out) !== null;
  }

  pan(fromNdc: { x: number; y: number }, toNdc: { x: number; y: number }): void {
    const a = this.panA;
    const b = this.panB;
    if (!this.groundAt(fromNdc.x, fromNdc.y, a) || !this.groundAt(toNdc.x, toNdc.y, b)) return;
    this.target.add(a.sub(b));
    this.fly = null;
    this.apply();
  }

  /** Zoom by a factor (above 1 zooms in), keeping the ground point under ndc fixed. */
  zoomAt(factor: number, ndcX: number, ndcY: number): void {
    const world = new Vector3();
    if (this.groundAt(ndcX, ndcY, world)) this.anchor = { world, ndc: new Vector2(ndcX, ndcY) };
    this.goalDistance = this.clampDistance(this.goalDistance / factor);
    this.fly = null;
    if (this.reducedMotion) this.update(1);
    this.onChange?.();
  }

  rotate(dTilt: number, dYaw: number): void {
    this.tilt = Math.min(Math.max(this.tilt + dTilt, 0), this.limits.maxTilt);
    this.yaw = Math.min(Math.max(this.yaw + dYaw, -this.limits.maxYaw), this.limits.maxYaw);
    this.apply();
  }

  flyTo(x: number, y: number, distance: number): void {
    const to = new Vector3(x, y, 0);
    const d = this.clampDistance(distance);
    if (this.reducedMotion) {
      this.setView(x, y, d);
      return;
    }
    this.fly = { to, dist: d };
    this.anchor = null;
    this.goalDistance = d;
    this.onChange?.();
  }

  /** Eases towards goals. dt in seconds. */
  update(dt: number): void {
    const k = this.reducedMotion ? 1 : 1 - Math.exp(-dt * 9);
    let changed = false;
    if (this.fly) {
      this.target.lerp(this.fly.to, k);
      if (this.target.distanceTo(this.fly.to) < 0.5) this.fly = null;
      changed = true;
    }
    if (Math.abs(this.distance - this.goalDistance) > this.goalDistance * 1e-4) {
      this.distance *= Math.pow(this.goalDistance / this.distance, k);
      changed = true;
      this.apply();
      if (this.anchor && !this.fly) {
        const now = this.tmp;
        if (this.groundAt(this.anchor.ndc.x, this.anchor.ndc.y, now)) this.target.add(this.anchor.world).sub(now);
      }
    } else if (this.anchor) this.anchor = null;
    if (changed) this.apply();
  }

  private clampDistance(d: number): number {
    return Math.min(Math.max(d, this.limits.minDistance), this.limits.maxDistance);
  }

  apply(): void {
    const st = Math.sin(this.tilt);
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    this.camera.up.set(-sy, cy, 0);
    this.camera.position.set(
      this.target.x + this.distance * st * sy,
      this.target.y - this.distance * st * cy,
      this.distance * Math.cos(this.tilt),
    );
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
    this.onChange?.();
  }
}
