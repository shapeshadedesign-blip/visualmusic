import { describe, expect, it } from 'vitest';
import { FlingDriver, FRICTION, VelocityTracker } from './inertia';

function rig() {
  const log = { panned: 0, tilt: 0, yaw: 0, calls: 0, maxTilt: 1.5 };
  return {
    log,
    tilt: 0.5,
    pan(from: { x: number; y: number }, to: { x: number; y: number }) {
      log.panned += to.x - from.x;
      log.calls++;
    },
    rotate(dTilt: number, dYaw: number) {
      this.tilt = Math.min(Math.max(this.tilt + dTilt, 0), log.maxTilt);
      log.yaw += dYaw;
      log.calls++;
    },
  };
}

describe('VelocityTracker', () => {
  it('reads units per second from recent movement', () => {
    const v = new VelocityTracker();
    v.add(0, 0, 0);
    v.add(50, 10, -5);
    const out = v.velocity(60);
    expect(out?.x).toBeCloseTo(200, 6);
    expect(out?.y).toBeCloseTo(-100, 6);
  });

  it('gives nothing when the pointer paused before the release', () => {
    const v = new VelocityTracker();
    v.add(0, 0, 0);
    v.add(50, 10, 0);
    expect(v.velocity(400)).toBeNull();
  });

  it('gives nothing for a single sample, or two samples at the same moment', () => {
    const v = new VelocityTracker();
    v.add(10, 0, 0);
    expect(v.velocity(12)).toBeNull();
    v.add(10, 5, 5);
    expect(v.velocity(12)).toBeNull();
  });

  it('ignores movement older than its window', () => {
    const v = new VelocityTracker();
    v.add(0, 0, 0);
    v.add(300, 1000, 0);
    v.add(340, 1010, 0);
    expect(v.velocity(345)?.x).toBeCloseTo(250, 6);
  });
});

describe('FlingDriver', () => {
  it('slows down and comes to rest', () => {
    const r = rig();
    const f = new FlingDriver();
    f.start('rotate', 0, 3);
    let steps = 0;
    while (f.active && steps < 2000) {
      f.step(1 / 60, r);
      steps++;
    }
    expect(f.active).toBe(false);
    expect(steps).toBeLessThan(600);
    expect(r.log.yaw).toBeGreaterThan(0);
  });

  it('covers the same distance at any frame rate', () => {
    const run = (dt: number): number => {
      const r = rig();
      const f = new FlingDriver();
      f.start('rotate', 0, 2);
      for (let t = 0; t < 4 && f.active; t += dt) f.step(dt, r);
      return r.log.yaw;
    };
    expect(run(1 / 30)).toBeCloseTo(run(1 / 120), 2);
    // The total is the starting speed over the friction.
    expect(run(1 / 60)).toBeCloseTo(2 / FRICTION, 1);
  });

  it('pans on from where the pointer let go', () => {
    const r = rig();
    const f = new FlingDriver();
    f.start('pan', 1.5, 0, { x: 0.1, y: 0 });
    f.step(1 / 60, r);
    expect(r.log.panned).toBeGreaterThan(0);
    expect(r.log.calls).toBe(1);
  });

  it('stops the tilt at its limit but keeps turning', () => {
    const r = rig();
    r.tilt = 1.49;
    const f = new FlingDriver();
    f.start('rotate', 3, 2);
    for (let i = 0; i < 30; i++) f.step(1 / 60, r);
    expect(r.tilt).toBe(1.5);
    expect(r.log.yaw).toBeGreaterThan(0.2);
  });

  it('caps how fast a fling may start', () => {
    const r = rig();
    const f = new FlingDriver();
    f.start('rotate', 0, 1000);
    f.step(0.05, r);
    expect(r.log.yaw).toBeLessThan(0.4);
  });

  it('a long stall covers what the missed frames would have', () => {
    const a = rig();
    const fa = new FlingDriver();
    fa.start('rotate', 0, 2);
    // Long enough for it to come to rest whatever the friction is.
    fa.step(8, a);
    expect(a.log.yaw).toBeCloseTo(2 / FRICTION, 2);
  });

  it('does not start for a slow release, and can be stopped', () => {
    const f = new FlingDriver();
    f.start('rotate', 0, 0.01);
    expect(f.active).toBe(false);
    f.start('rotate', 0, 2);
    expect(f.active).toBe(true);
    f.stop();
    expect(f.step(1 / 60, rig())).toBe(false);
  });

  it('ignores a non-finite release', () => {
    const f = new FlingDriver();
    f.start('pan', Number.NaN, 1, { x: 0, y: 0 });
    expect(f.active).toBe(false);
  });
});
