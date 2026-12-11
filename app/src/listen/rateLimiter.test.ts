import { describe, expect, it } from 'vitest';
import { RateLimiter } from './rateLimiter';

describe('RateLimiter', () => {
  it('allows the limit within a window and then refuses, saying when to retry', () => {
    let t = 1000;
    const rl = new RateLimiter(3, 60_000, () => t);
    expect(rl.tryAcquire()).toEqual({ ok: true });
    t += 10_000;
    expect(rl.tryAcquire()).toEqual({ ok: true });
    t += 10_000;
    expect(rl.tryAcquire()).toEqual({ ok: true });
    t += 10_000;
    expect(rl.tryAcquire()).toEqual({ ok: false, retryAfterMs: 30_000 });
  });

  it('allows again once the oldest call leaves the window', () => {
    let t = 0;
    const rl = new RateLimiter(2, 1000, () => t);
    rl.tryAcquire();
    t = 500;
    rl.tryAcquire();
    t = 999;
    expect(rl.tryAcquire().ok).toBe(false);
    t = 1000;
    expect(rl.tryAcquire()).toEqual({ ok: true });
    t = 1001;
    expect(rl.tryAcquire().ok).toBe(false);
  });

  it('does not count refused calls against the window', () => {
    let t = 0;
    const rl = new RateLimiter(1, 1000, () => t);
    rl.tryAcquire();
    for (t = 1; t < 900; t += 100) rl.tryAcquire();
    t = 1000;
    expect(rl.tryAcquire()).toEqual({ ok: true });
  });
});

describe('RateLimiter.penalize', () => {
  it('refuses every call during the cooldown, saying how long is left, then allows again', () => {
    let t = 0;
    const rl = new RateLimiter(5, 1000, () => t);
    rl.penalize(60_000);
    expect(rl.tryAcquire()).toEqual({ ok: false, retryAfterMs: 60_000 });
    t = 59_999;
    expect(rl.tryAcquire()).toEqual({ ok: false, retryAfterMs: 1 });
    t = 60_000;
    expect(rl.tryAcquire()).toEqual({ ok: true });
  });

  it('never shortens a cooldown that is already running', () => {
    let t = 0;
    const rl = new RateLimiter(5, 1000, () => t);
    rl.penalize(60_000);
    t = 10_000;
    rl.penalize(5_000);
    expect(rl.tryAcquire()).toEqual({ ok: false, retryAfterMs: 50_000 });
  });
});
