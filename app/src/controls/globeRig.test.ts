import { PerspectiveCamera, Vector2, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { GlobeRig } from './globeRig';

const R = 400;

function rig(distance = 1800): GlobeRig {
  const camera = new PerspectiveCamera(32, 1.5, 10, 30000);
  camera.updateProjectionMatrix();
  return new GlobeRig(camera, R, { minDistance: 90, maxDistance: 4000, maxTilt: 1.35 }, distance);
}

const close = (a: Vector3, b: Vector3, digits = 5): void => {
  expect(a.x).toBeCloseTo(b.x, digits);
  expect(a.y).toBeCloseTo(b.y, digits);
  expect(a.z).toBeCloseTo(b.z, digits);
};

describe('GlobeRig', () => {
  it('starts looking at the front pole from outside, with the camera on the +z axis', () => {
    const r = rig();
    close(r.camera.position, new Vector3(0, 0, R + 1800 * Math.cos(0.25)).add(new Vector3(0, -1800 * Math.sin(0.25), 0)));
    expect(r.camera.position.z).toBeGreaterThan(R);
  });

  it('keeps the globe under the pointer when dragged', () => {
    const r = rig();
    const grabbed = new Vector3();
    const from = new Vector2(0.1, 0.05);
    const to = new Vector2(-0.2, 0.15);
    r.surfaceAt(from.x, from.y, grabbed);
    r.pan(from, to);
    const now = new Vector3();
    expect(r.surfaceAt(to.x, to.y, now)).toBe(true);
    close(now, grabbed, 4);
  });

  it('keeps the frame orthonormal however far it is dragged', () => {
    const r = rig();
    for (let i = 0; i < 200; i++) r.pan({ x: 0.2, y: 0.1 }, { x: -0.1 + 0.001 * i, y: -0.05 });
    expect(r.n.length()).toBeCloseTo(1, 9);
    expect(r.u.length()).toBeCloseTo(1, 9);
    expect(r.n.dot(r.u)).toBeCloseTo(0, 9);
  });

  it('can be turned all the way round, and tilted only so far', () => {
    const r = rig();
    const before = r.u.clone();
    for (let i = 0; i < 360; i++) r.rotate(0, (2 * Math.PI) / 360);
    close(r.u, before, 5);
    r.rotate(10, 0);
    expect(r.tilt).toBe(1.35);
    r.rotate(-20, 0);
    expect(r.tilt).toBe(0);
  });

  it('zooms towards the point under the cursor and keeps it there', () => {
    const r = rig();
    r.reducedMotion = true;
    const ndc = new Vector2(0.3, -0.1);
    const before = new Vector3();
    r.surfaceAt(ndc.x, ndc.y, before);
    r.zoomAt(4, ndc.x, ndc.y);
    expect(r.distance).toBeCloseTo(450, 3);
    const after = new Vector3();
    r.surfaceAt(ndc.x, ndc.y, after);
    close(after, before, 3);
  });

  it('keeps the distance between its limits', () => {
    const r = rig();
    r.reducedMotion = true;
    r.zoomAt(1e6, 0, 0);
    expect(r.distance).toBe(90);
    r.zoomAt(1e-6, 0, 0);
    expect(r.distance).toBe(4000);
  });

  it('gives the nearest point of the horizon when the pointer is off the globe', () => {
    const r = rig();
    const out = new Vector3();
    expect(r.surfaceAt(0.99, 0.99, out)).toBe(false);
    expect(out.length()).toBeCloseTo(1, 9);
  });

  it('flies to a direction and settles there', () => {
    const r = rig();
    const to = new Vector3(1, 1, -1).normalize();
    r.flyTo(to, 300, 0.5);
    expect(r.animating).toBe(true);
    for (let i = 0; i < 600 && r.animating; i++) r.update(1 / 60);
    expect(r.animating).toBe(false);
    close(r.n, to, 3);
    expect(r.distance).toBeCloseTo(300, 0);
    expect(r.tilt).toBeCloseTo(0.5, 2);
  });

  it('rises over a long flight, so it goes further out than where it starts and ends', () => {
    const r = rig(300);
    r.flyTo(new Vector3(0, 0, -1), 300);
    let peak = 0;
    for (let i = 0; i < 600 && r.animating; i++) {
      r.update(1 / 60);
      peak = Math.max(peak, r.distance);
    }
    expect(peak).toBeGreaterThan(600);
  });

  it('jumps at once with reduced motion', () => {
    const r = rig();
    r.reducedMotion = true;
    const to = new Vector3(-1, 0.2, 0.3).normalize();
    r.flyTo(to, 250, 0.4);
    expect(r.animating).toBe(false);
    close(r.n, to, 6);
    expect(r.distance).toBeCloseTo(250, 6);
  });

  it('recovers when its up vector is lost', () => {
    const r = rig();
    r.u.set(Number.NaN, Number.NaN, Number.NaN);
    r.setView(new Vector3(0.3, 0.4, 0.5), 500);
    expect(Number.isFinite(r.camera.position.x)).toBe(true);
    expect(r.u.dot(r.n)).toBeCloseTo(0, 9);
  });
});

describe('GlobeRig tilt past the horizon', () => {
  const free = (distance: number): GlobeRig => {
    const camera = new PerspectiveCamera(32, 1.5, 10, 30000);
    camera.updateProjectionMatrix();
    return new GlobeRig(camera, R, { minDistance: 90, maxDistance: 4000, maxTilt: Math.PI }, distance);
  };

  it('tilts past the horizon, and right round to the far side from high up', () => {
    const r = free(2000);
    r.rotate(10, 0);
    expect(r.tilt).toBeCloseTo(Math.PI, 6);
    expect(r.camera.position.length()).toBeGreaterThan(R);
  });

  it('never lets the camera sink into the globe, however close it is', () => {
    for (const d of [90, 200, 500, 800, 1500]) {
      const r = free(d);
      r.rotate(10, 0);
      expect(r.camera.position.length()).toBeGreaterThanOrEqual(R);
    }
  });

  it('lowers the allowed tilt when zooming in', () => {
    const r = free(2000);
    r.rotate(10, 0);
    const high = r.tilt;
    r.zoomAt(20, 0, 0);
    r.reducedMotion = true;
    r.update(1);
    expect(r.tilt).toBeLessThan(high);
    expect(r.camera.position.length()).toBeGreaterThanOrEqual(R);
  });
});
