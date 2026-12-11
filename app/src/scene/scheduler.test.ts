import { describe, expect, it } from 'vitest';
import { frameInterval, isActive, MAX_FPS, nextDelay, PULSE_FPS, SETTLE_MS, shouldDraw, type FrameDemand } from './scheduler';

const still: FrameDemand = { hidden: false, dirty: false, active: false, pulsing: false };

describe('frame scheduling', () => {
  it('asks for no frames when nothing changes', () => {
    expect(frameInterval(still)).toBe(Infinity);
    expect(nextDelay(still, 1000)).toBeNull();
    expect(shouldDraw(still, 1e6)).toBe(false);
  });

  it('draws nothing while the page is hidden, whatever else is going on', () => {
    const d = { ...still, hidden: true, dirty: true, active: true, pulsing: true };
    expect(nextDelay(d, 1e6)).toBeNull();
    expect(shouldDraw(d, 1e6)).toBe(false);
  });

  it('caps a moving view at 60 fps even when frames arrive at 120 Hz', () => {
    const moving = { ...still, active: true };
    expect(frameInterval(moving)).toBeCloseTo(1000 / MAX_FPS);
    expect(shouldDraw(moving, 1000 / 120)).toBe(false);
    expect(shouldDraw(moving, 1000 / 60)).toBe(true);
  });

  it('draws a pending change as soon as the frame gap allows', () => {
    const d = { ...still, dirty: true };
    expect(shouldDraw(d, 1000)).toBe(true);
    expect(nextDelay(d, 1000)).toBe(0);
    expect(nextDelay(d, 5)).toBeGreaterThan(5);
  });

  it('runs pulses at 30 fps while the camera is still, and prefers 60 while it moves', () => {
    const pulsing = { ...still, pulsing: true };
    expect(frameInterval(pulsing)).toBeCloseTo(1000 / PULSE_FPS);
    expect(frameInterval({ ...pulsing, active: true })).toBeCloseTo(1000 / MAX_FPS);
  });

  it('treats the view as settled only after the settle window', () => {
    expect(isActive(100, 100 - SETTLE_MS + 1)).toBe(true);
    expect(isActive(100, 100 - SETTLE_MS)).toBe(false);
  });
});
