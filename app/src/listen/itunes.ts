import { RateLimiter } from './rateLimiter';
import { validId, validUpc } from './platforms';

/**
 * Apple Music album ids by barcode, from the keyless iTunes lookup API. The API allows cross-origin reads and
 * is limited to about 20 calls a minute. Only the collection id is read: preview URLs in the response are
 * never touched (the API's terms restrict them).
 */

/**
 * Observed on the live API: a barcode it knows returns 1 or 2 albums; a barcode it does not know returns
 * either nothing or a long list of unrelated albums (14 to 24 in the checks). More than this is treated as no match.
 */
export const MAX_RESULTS = 3;

export function lookupUrl(upc: string): string | null {
  const ok = validUpc(upc);
  return ok === null ? null : `https://itunes.apple.com/lookup?upc=${ok}&entity=album`;
}

/** The collection id of the first album in a lookup response, or null for no match, a long (unrelated) list or a malformed body. */
export function parseLookup(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const results = (body as { results?: unknown }).results;
  if (!Array.isArray(results) || results.length === 0 || results.length > MAX_RESULTS) return null;
  for (const r of results) {
    if (typeof r !== 'object' || r === null) continue;
    const row = r as { wrapperType?: unknown; collectionType?: unknown; collectionId?: unknown };
    if (row.wrapperType !== 'collection' || row.collectionType !== 'Album') continue;
    const id = validId('apple', row.collectionId);
    if (id !== null) return id;
  }
  return null;
}

export type LookupResult =
  | { status: 'found'; id: string }
  | { status: 'none' }
  | { status: 'error'; reason: 'rate' | 'network'; retryAfterMs?: number };

type CacheStore = Pick<Storage, 'getItem' | 'setItem'>;

export const SESSION_KEY = 'visual-music.apple-lookups';
const SESSION_LIMIT = 300;
const TIMEOUT_MS = 8000;
/** How long lookups stop after the API answers 403 or 429. */
const COOLDOWN_MS = 60_000;

export interface ResolverOptions {
  fetch: typeof fetch;
  limiter: RateLimiter;
  /** sessionStorage: cleared when the tab closes. Null keeps the cache in memory only. */
  session: CacheStore | null;
}

/** Looks barcodes up, at most once per barcode per session, within the rate limit. Failures are not cached. */
export class AppleResolver {
  /** id string, or null for "looked up, no match". */
  private readonly cache = new Map<string, string | null>();
  private readonly inflight = new Map<string, Promise<LookupResult>>();

  constructor(private readonly opts: ResolverOptions) {
    this.restore();
  }

  /** What is already known without a request: undefined = unknown, null = no match, string = id. */
  peek(upc: string): string | null | undefined {
    return this.cache.get(upc);
  }

  lookup(upc: string): Promise<LookupResult> {
    const url = lookupUrl(upc);
    if (url === null) return Promise.resolve({ status: 'none' });
    const known = this.cache.get(upc);
    if (known !== undefined) return Promise.resolve(known === null ? { status: 'none' } : { status: 'found', id: known });
    const pending = this.inflight.get(upc);
    if (pending) return pending;
    const gate = this.opts.limiter.tryAcquire();
    if (!gate.ok) return Promise.resolve({ status: 'error', reason: 'rate', retryAfterMs: gate.retryAfterMs });
    const run = this.fetchId(upc, url).finally(() => this.inflight.delete(upc));
    this.inflight.set(upc, run);
    return run;
  }

  private async fetchId(upc: string, url: string): Promise<LookupResult> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const res = await this.opts.fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      // 403 and 429 are the API's own rate limit; do not cache them as "no match", and stop asking for a while.
      if (res.status === 403 || res.status === 429) {
        this.opts.limiter.penalize(COOLDOWN_MS);
        return { status: 'error', reason: 'rate', retryAfterMs: COOLDOWN_MS };
      }
      if (!res.ok) return { status: 'error', reason: 'network' };
      // The API labels JSON as text/javascript, so read the text and parse it ourselves.
      const id = parseLookup(JSON.parse(await res.text()));
      this.remember(upc, id);
      return id === null ? { status: 'none' } : { status: 'found', id };
    } catch {
      return { status: 'error', reason: 'network' };
    } finally {
      clearTimeout(timer);
    }
  }

  private remember(upc: string, id: string | null): void {
    this.cache.set(upc, id);
    const store = this.opts.session;
    if (!store) return;
    try {
      const entries = [...this.cache].slice(-SESSION_LIMIT);
      store.setItem(SESSION_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // Storage full or blocked: the in-memory cache still works.
    }
  }

  private restore(): void {
    const store = this.opts.session;
    if (!store) return;
    try {
      const raw = store.getItem(SESSION_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
      for (const [upc, id] of Object.entries(parsed)) {
        if (validUpc(upc) === null) continue;
        if (id === null) this.cache.set(upc, null);
        else if (typeof id === 'string' && validId('apple', id) !== null) this.cache.set(upc, id);
      }
    } catch {
      // A corrupt entry is ignored; it is rewritten on the next lookup.
    }
  }
}
