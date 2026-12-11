import { describe, expect, it } from 'vitest';
import { dragAction, twoFingerStep, TILT_PER_PIXEL } from './gesture';

const f = (ax: number, ay: number, bx: number, by: number): [{ x: number; y: number }, { x: number; y: number }] => [{ x: ax, y: ay }, { x: bx, y: by }];

describe('twoFingerStep', () => {
  it('does nothing when the fingers do not move', () => {
    expect(twoFingerStep(f(0, 0, 100, 0), f(0, 0, 100, 0))).toEqual({ zoom: 1, dTilt: -0, dYaw: 0 });
  });

  it('zooms when the fingers move apart, and only zooms', () => {
    const s = twoFingerStep(f(100, 100, 200, 100), f(80, 100, 220, 100));
    expect(s.zoom).toBeCloseTo(1.4, 9);
    expect(s.dYaw).toBeCloseTo(0, 9);
    expect(s.dTilt).toBeCloseTo(0, 9);
  });

  it('tilts towards the horizon when both fingers move up together', () => {
    const s = twoFingerStep(f(100, 300, 200, 300), f(100, 280, 200, 280));
    expect(s.dTilt).toBeCloseTo(20 * TILT_PER_PIXEL, 9);
    expect(s.zoom).toBeCloseTo(1, 9);
    expect(s.dYaw).toBeCloseTo(0, 9);
  });

  it('tilts back when both fingers move down, and takes the smaller of two unequal moves', () => {
    const s = twoFingerStep(f(100, 300, 200, 300), f(100, 310, 200, 340));
    expect(s.dTilt).toBeCloseTo(-10 * TILT_PER_PIXEL, 9);
  });

  it('does not tilt when the fingers move in opposite directions (a pinch up and down)', () => {
    const s = twoFingerStep(f(150, 100, 150, 200), f(150, 80, 150, 220));
    expect(s.dTilt).toBeCloseTo(0, 9);
    expect(s.zoom).toBeGreaterThan(1);
  });

  it('turns clockwise when the fingers twist clockwise, and keeps the distance', () => {
    // From a horizontal pair to one turned a quarter clockwise on screen (y grows downwards).
    const s = twoFingerStep(f(-50, 0, 50, 0), f(0, -50, 0, 50));
    expect(s.dYaw).toBeCloseTo(Math.PI / 2, 9);
    expect(s.zoom).toBeCloseTo(1, 9);
  });

  it('takes the short way round the half turn', () => {
    const s = twoFingerStep(f(-50, 0.001, 50, -0.001), f(-50, -0.001, 50, 0.001));
    expect(Math.abs(s.dYaw)).toBeLessThan(0.01);
  });

  it('ignores fingers that are on the same spot', () => {
    const s = twoFingerStep(f(10, 10, 10, 10), f(20, 20, 20, 20));
    expect(s.zoom).toBe(1);
    expect(s.dYaw).toBe(0);
  });
});

describe('dragAction', () => {
  it('a plain drag orbits the flat map and pans the globe', () => {
    expect(dragAction(true, 'orbit')).toBe('orbit');
    expect(dragAction(true, 'pan')).toBe('pan');
  });
  it('right-, middle- or modifier-drag does the other one', () => {
    expect(dragAction(false, 'orbit')).toBe('pan');
    expect(dragAction(false, 'pan')).toBe('orbit');
  });
});
