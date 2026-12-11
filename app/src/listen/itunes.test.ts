import { describe, expect, it } from 'vitest';
import empty from './fixtures/itunes-upc-empty.json';
import hit from './fixtures/itunes-upc-hit.json';
import unrelated from './fixtures/itunes-upc-unrelated-list.json';
import { AppleResolver, MAX_RESULTS, SESSION_KEY, lookupUrl, parseLookup } from './itunes';
import { RateLimiter } from './rateLimiter';

describe('lookupUrl', () => {
  it('asks for albums by barcode and refuses anything that is not a barcode', () => {
    expect(lookupUrl('028942715523')).toBe('https://itunes.apple.com/lookup?upc=028942715523&entity=album');
    expect(lookupUrl('028942715523&country=x')).toBeNull();
    expect(lookupUrl('')).toBeNull();
  });
});

describe('parseLookup on real responses', () => {
  it('takes the collection id of the first album in a hit', () => {
    expect(hit.resultCount).toBe(2);
    expect(parseLookup(hit)).toBe('6812041311');
  });

  it('finds no match in an empty result', () => {
    expect(parseLookup(empty)).toBeNull();
  });

  it('treats a long list of unrelated albums (what the API returns for some unknown barcodes) as no match', () => {
    expect(unrelated.results.length).toBeGreaterThan(MAX_RESULTS);
    expect(parseLookup(unrelated)).toBeNull();
  });

  it('skips results that are not albums and ignores malformed bodies', () => {
    const video = { wrapperType: 'track', kind: 'music-video', trackId: 5 };
    expect(parseLookup({ results: [video, (hit.results as unknown[])[1]] })).toBe('6812039941');
    expect(parseLookup({ results: [video] })).toBeNull();
    expect(parseLookup({ results: [{ wrapperType: 'collection', collectionType: 'Album', collectionId: '12/../3' }] })).toBeNull();
    expect(parseLookup({ results: [{ wrapperType: 'collection', collectionType: 'Album', collectionId: -1 }] })).toBeNull();
    expect(parseLookup(null)).toBeNull();
    expect(parseLookup('[]')).toBeNull();
    expect(parseLookup({})).toBeNull();
  });

  it('never reads a preview URL: only the id is returned', () => {
    const withPreview = { results: [{ wrapperType: 'collection', collectionType: 'Album', collectionId: 77, previewUrl: 'https://example.invalid/p.m4a' }] };
    expect(parseLookup(withPreview)).toBe('77');
  });
});

function memorySession(initial?: Record<string, string>) {
  const data = new Map(Object.entries(initial ?? {}));
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

function resolver(responses: Array<unknown | Error | number>, opts: { session?: ReturnType<typeof memorySession> | null; limit?: number } = {}) {
  const calls: string[] = [];
  let t = 0;
  const fetcher = (async (url: string) => {
    calls.push(url);
    const r = responses.shift();
    if (r instanceof Error) throw r;
    if (typeof r === 'number') return new Response('', { status: r });
    // The real API labels its JSON text/javascript; the resolver must not depend on the content type.
    return new Response(JSON.stringify(r), { status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8' } });
  }) as unknown as typeof fetch;
  const session = opts.session === undefined ? memorySession() : opts.session;
  const r = new AppleResolver({ fetch: fetcher, limiter: new RateLimiter(opts.limit ?? 5, 60_000, () => t), session });
  return { r, calls, session, advance: (ms: number) => (t += ms) };
}

describe('AppleResolver', () => {
  it('finds an id and asks the network once per barcode', async () => {
    const { r, calls } = resolver([hit]);
    expect(await r.lookup('028942715523')).toEqual({ status: 'found', id: '6812041311' });
    expect(await r.lookup('028942715523')).toEqual({ status: 'found', id: '6812041311' });
    expect(calls).toEqual(['https://itunes.apple.com/lookup?upc=028942715523&entity=album']);
    expect(r.peek('028942715523')).toBe('6812041311');
  });

  it('shares one request between simultaneous lookups of the same barcode', async () => {
    const { r, calls } = resolver([hit]);
    const [a, b] = await Promise.all([r.lookup('028942715523'), r.lookup('028942715523')]);
    expect(a).toEqual(b);
    expect(calls).toHaveLength(1);
  });

  it('remembers "no match" as well, so a click does not repeat a lookup that cannot succeed', async () => {
    const { r, calls } = resolver([empty]);
    expect(await r.lookup('5099902988320')).toEqual({ status: 'none' });
    expect(await r.lookup('5099902988320')).toEqual({ status: 'none' });
    expect(calls).toHaveLength(1);
    expect(r.peek('5099902988320')).toBeNull();
    expect(r.peek('028942715523')).toBeUndefined();
  });

  it('stops at the rate limit without calling the network, and recovers when the window passes', async () => {
    const { r, calls, advance } = resolver([empty, empty, hit], { limit: 2 });
    await r.lookup('111111111111');
    await r.lookup('222222222222');
    const refused = await r.lookup('028942715523');
    expect(refused).toMatchObject({ status: 'error', reason: 'rate' });
    expect(calls).toHaveLength(2);
    expect(r.peek('028942715523')).toBeUndefined();
    advance(60_001);
    expect(await r.lookup('028942715523')).toMatchObject({ status: 'found' });
  });

  it('reports network failures and server rate responses without caching them', async () => {
    const { r, calls, advance } = resolver([new Error('offline'), 429, 500, hit]);
    expect(await r.lookup('028942715523')).toEqual({ status: 'error', reason: 'network' });
    expect(await r.lookup('028942715523')).toMatchObject({ status: 'error', reason: 'rate' });
    advance(60_001);
    expect(await r.lookup('028942715523')).toEqual({ status: 'error', reason: 'network' });
    expect(await r.lookup('028942715523')).toMatchObject({ status: 'found' });
    expect(calls).toHaveLength(4);
  });

  it.each([403, 429])('refuses further lookups for 60 seconds after HTTP %i, without calling the network', async (status) => {
    const { r, calls, advance } = resolver([status, hit]);
    expect(await r.lookup('028942715523')).toEqual({ status: 'error', reason: 'rate', retryAfterMs: 60_000 });
    advance(20_000);
    expect(await r.lookup('5099902988320')).toEqual({ status: 'error', reason: 'rate', retryAfterMs: 40_000 });
    expect(calls).toHaveLength(1);
    advance(40_000);
    expect(await r.lookup('028942715523')).toMatchObject({ status: 'found' });
    expect(calls).toHaveLength(2);
  });

  it('does not start a cooldown for other failures', async () => {
    const { r, calls } = resolver([500, new Error('offline'), hit]);
    await r.lookup('028942715523');
    await r.lookup('028942715523');
    expect(await r.lookup('028942715523')).toMatchObject({ status: 'found' });
    expect(calls).toHaveLength(3);
  });

  it('treats an unreadable body as a network error', async () => {
    const calls: string[] = [];
    const r = new AppleResolver({
      fetch: (async (url: string) => (calls.push(url), new Response('<html>', { status: 200 }))) as unknown as typeof fetch,
      limiter: new RateLimiter(5, 60_000),
      session: null,
    });
    expect(await r.lookup('028942715523')).toEqual({ status: 'error', reason: 'network' });
  });

  it('does not call the network for a value that is not a barcode', async () => {
    const { r, calls } = resolver([]);
    expect(await r.lookup('not-a-barcode')).toEqual({ status: 'none' });
    expect(calls).toEqual([]);
  });

  it('writes results to session storage and a new resolver reads them back without a request', async () => {
    const session = memorySession();
    const first = resolver([hit], { session });
    await first.r.lookup('028942715523');
    expect(JSON.parse(session.data.get(SESSION_KEY) as string)).toEqual({ '028942715523': '6812041311' });
    const second = resolver([], { session });
    expect(await second.r.lookup('028942715523')).toEqual({ status: 'found', id: '6812041311' });
    expect(second.calls).toEqual([]);
  });

  it('ignores corrupt or tampered session entries', async () => {
    const bad = memorySession({ [SESSION_KEY]: JSON.stringify({ '028942715523': '../x', 'zzz': '5', '5099902988320': 12 }) });
    const { r } = resolver([], { session: bad });
    expect(r.peek('028942715523')).toBeUndefined();
    expect(r.peek('5099902988320')).toBeUndefined();
    const garbage = memorySession({ [SESSION_KEY]: '{not json' });
    expect(() => resolver([], { session: garbage })).not.toThrow();
  });

  it('works with no session storage', async () => {
    const { r } = resolver([hit], { session: null });
    expect(await r.lookup('028942715523')).toMatchObject({ status: 'found' });
  });
});
