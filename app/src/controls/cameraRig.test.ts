import { PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import { CameraRig, wrapAngle } from './cameraRig';

function rig(): CameraRig {
  const camera = new PerspectiveCamera(32, 1.5, 10, 30000);
  camera.updateProjectionMatrix();
  return new CameraRig(camera, { minDistance: 90, maxDistance: 9000, maxTilt: 1.5, maxYaw: Infinity });
}

describe('CameraRig turning', () => {
  it('can be turned all the way round, any number of times', () => {
    const r = rig();
    for (let i = 0; i < 720; i++) r.rotate(0, (2 * Math.PI) / 360);
    expect(r.yaw).toBeCloseTo(4 * Math.PI, 6);
    expect(Number.isFinite(r.camera.position.x)).toBe(true);
  });

  it('looks at its target at every tilt, with a usable up vector', () => {
    const r = rig();
    for (const tilt of [0, 0.3, 0.8, 1.2, 1.5]) {
      r.tilt = 0;
      r.rotate(tilt, 0.7);
      const dir = r.target.clone().sub(r.camera.position).normalize();
      const fwd = new (r.target.constructor as new () => typeof r.target)();
      r.camera.getWorldDirection(fwd);
      expect(fwd.dot(dir)).toBeCloseTo(1, 6);
      expect(r.camera.up.length()).toBeCloseTo(1, 9);
      expect(Math.abs(r.camera.up.dot(dir))).toBeLessThan(1e-9);
    }
  });

  it('keeps the tilt between flat on and the horizon', () => {
    const r = rig();
    r.rotate(10, 0);
    expect(r.tilt).toBe(1.5);
    r.rotate(-10, 0);
    expect(r.tilt).toBe(0);
  });

  it('does not throw the map about when the pointer is near the horizon', () => {
    const r = rig();
    r.rotate(1.5, 0);
    const before = r.target.clone();
    r.pan({ x: 0, y: 0.99 }, { x: 0, y: 0.98 });
    expect(r.target.distanceTo(before)).toBeLessThan(r.distance * 8);
  });
});

describe('CameraRig with no tilt limit', () => {
  const free = (): CameraRig => new CameraRig(new PerspectiveCamera(32, 1.5, 10, 30000), { minDistance: 90, maxDistance: 9000, maxTilt: Math.PI, maxYaw: Infinity });

  it('tilts over the top and underneath, all the way round and back', () => {
    const r = free();
    r.tilt = 0;
    for (let i = 0; i < 720; i++) r.rotate((2 * Math.PI) / 360, 0);
    expect(r.tilt).toBeCloseTo(0, 6);
    expect(Math.abs(r.tilt)).toBeLessThanOrEqual(Math.PI);
  });

  it('can be put under the map, looking up at it, with a usable view', () => {
    const r = free();
    r.tilt = 0;
    r.rotate(2.5, 0.4);
    expect(r.camera.position.z).toBeLessThan(0);
    expect(r.camera.up.length()).toBeCloseTo(1, 9);
    const dir = r.target.clone().sub(r.camera.position).normalize();
    expect(Math.abs(r.camera.up.dot(dir))).toBeLessThan(1e-9);
  });
});

describe('wrapAngle', () => {
  it('brings any angle into (-pi, pi]', () => {
    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(-Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(3 * Math.PI + 0.2)).toBeCloseTo(-Math.PI + 0.2, 9);
    expect(wrapAngle(-7)).toBeCloseTo(-7 + 2 * Math.PI, 9);
  });
});
