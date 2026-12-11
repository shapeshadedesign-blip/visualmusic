export type Acquire = { ok: true } | { ok: false; retryAfterMs: number };

/** Sliding-window limiter: at most `limit` calls in any `windowMs`. The clock is injected so tests need no timers. */
export class RateLimiter {
  private readonly stamps: number[] = [];
  private cooldownUntil = 0;

  constructor(private readonly limit: number, private readonly windowMs: number, private readonly now: () => number = Date.now) {}

  tryAcquire(): Acquire {
    const t = this.now();
    if (t < this.cooldownUntil) return { ok: false, retryAfterMs: this.cooldownUntil - t };
    while (this.stamps.length > 0 && (this.stamps[0] as number) <= t - this.windowMs) this.stamps.shift();
    if (this.stamps.length >= this.limit) {
      return { ok: false, retryAfterMs: Math.max(1, (this.stamps[0] as number) + this.windowMs - t) };
    }
    this.stamps.push(t);
    return { ok: true };
  }

  /** The other side said stop: refuse every call for `ms`, whatever the window holds. A longer cooldown is never shortened. */
  penalize(ms: number): void {
    this.cooldownUntil = Math.max(this.cooldownUntil, this.now() + ms);
  }
}
