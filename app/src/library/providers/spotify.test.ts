import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../../listen/rateLimiter';
import long from '../fixtures/spotify-top-long.json';
import mediumOne from '../fixtures/spotify-top-medium-page1.json';
import mediumTwo from '../fixtures/spotify-top-medium-page2.json';
import recent from '../fixtures/spotify-recently-played.json';
import short from '../fixtures/spotify-top-short.json';
import { combineLists, createSpotifyProvider, parseRecentlyPlayed, parseTopArtists, SpotifyError, type TokenSource } from './spotify';

const RADIOHEAD = '4Z8W4fKeB5YxbusRsdQVPb';
const json = (body: unknown, init: ResponseInit = {}): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' }, ...init });

/** Routes requests by URL to fixtures and records them. */
function api(routes: Record<string, () => Response>, log: string[] = []) {
  const fetchFn = ((url: string, init: RequestInit) => {
    log.push(`${url}|${(init.headers as Record<string, string>).Authorization}`);
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) return Promise.reject(new Error(`unexpected ${url}`));
    return Promise.resolve((routes[key] as () => Response)());
  }) as unknown as typeof fetch;
  return { fetchFn, log };
}

const happyRoutes = (): Record<string, () => Response> => ({
  'time_range=short_term': () => json(short),
  'offset=50&time_range=medium_term': () => json(mediumTwo),
  'time_range=medium_term': () => json(mediumOne),
  'time_range=long_term': () => json(long),
  'recently-played': () => json(recent),
});

function setup(routes: Record<string, () => Response>, session?: TokenSource, clock = { t: 1000 }) {
  const log: string[] = [];
  const { fetchFn } = api(routes, log);
  const tokens: TokenSource = session ?? { getAccessToken: () => Promise.resolve('tok') };
  const limiter = new RateLimiter(20, 60_000, () => clock.t);
  const provider = createSpotifyProvider({ fetch: fetchFn, session: tokens, limiter, now: () => clock.t });
  return { provider, log, limiter, clock };
}

describe('parsers', () => {
  it('reads artists from a top-artists page and reports the next page', () => {
    const p = parseTopArtists(mediumOne);
    // The third item has an id that is not a Spotify id, so it is dropped.
    expect(p.artists.map((a) => a.name)).toEqual(['Radiohead', 'Boards of Canada']);
    expect(p.next).toContain('offset=50');
    expect(parseTopArtists(short).next).toBeNull();
  });

  it('rejects a body that is not a page of items', () => {
    for (const bad of [null, 'x', {}, { items: 'no' }, []]) expect(() => parseTopArtists(bad)).toThrow(SpotifyError);
    for (const bad of [null, {}, { items: {} }]) expect(() => parseRecentlyPlayed(bad)).toThrow(SpotifyError);
  });

  it('keeps an artist with no name as an empty name, so the matcher counts it as unnamed', () => {
    expect(parseTopArtists(long).artists.map((a) => a.name)).toEqual(['Radiohead', 'Sigur Rós', '']);
    const odd = { items: [{ id: RADIOHEAD, name: 42 }, { id: RADIOHEAD, name: 'A\u0000B‮c' }] };
    expect(parseTopArtists(odd).artists.map((a) => a.name)).toEqual(['', 'A B c']);
  });

  it('cuts a very long name', () => {
    expect(parseTopArtists({ items: [{ id: RADIOHEAD, name: 'x'.repeat(5000) }] }).artists[0]?.name).toHaveLength(200);
  });

  it('lists every artist of every recent play, once per play', () => {
    expect(parseRecentlyPlayed(recent).map((a) => a.name)).toEqual(['Radiohead', 'Radiohead', 'Sigur Rós', 'Björk']);
  });

  it('skips recent plays without usable artists', () => {
    expect(parseRecentlyPlayed({ items: [{ track: null }, { track: { artists: 'x' } }, 5, { track: { artists: [{ id: 'bad', name: 'x' }] } }] })).toEqual([]);
  });

  it('ignores everything else in the response (genres, images, popularity are never read)', () => {
    const a = parseTopArtists(short).artists[0] as object;
    expect(Object.keys(a).sort()).toEqual(['id', 'name']);
  });
});

describe('combineLists', () => {
  it('scores rank within each list, adds across lists, and keeps artists apart by id', () => {
    const lists = [
      { origin: 'top-short', artists: parseTopArtists(short).artists },
      { origin: 'top-long', artists: parseTopArtists(long).artists },
    ];
    const out = combineLists(lists, parseRecentlyPlayed(recent));
    const by = Object.fromEntries(out.map((a) => [a.name + a.origins.join(), a]));
    const radiohead = out.find((a) => a.name === 'Radiohead');
    expect(radiohead?.origins).toEqual(['top-short', 'top-long', 'recent']);
    // second of four in short (0.75), first of three in long (1), two recent plays (0.1)
    expect(radiohead?.weight).toBeCloseTo(0.75 + 1 + 0.1, 10);
    expect(out.filter((a) => a.name === 'Mono')).toHaveLength(1);
    expect(by).toBeTruthy();
    expect(out.every((a) => a.weight > 0 && a.mbid === null)).toBe(true);
  });

  it('keeps two artists with one name as two entries', () => {
    const two = [{ id: '1Xyo4u8uXC1ZmMpatF05PJ', name: 'Mono' }, { id: '5K4W6rqBFWDnAN6FQUkS6x', name: 'Mono' }];
    expect(combineLists([{ origin: 'top-short', artists: two }], [])).toHaveLength(2);
  });
});

describe('SpotifyProvider.load', () => {
  it('reads three top lists (following the one next page) and the recent plays, in one snapshot', async () => {
    const t = setup(happyRoutes());
    const snap = await t.provider.load();
    expect(snap.source).toBe('spotify');
    expect(snap.takenAt).toBe(1000);
    expect(t.log).toHaveLength(5);
    expect(t.log.map((l) => l.split('|')[0])).toEqual([
      'https://api.spotify.com/v1/me/top/artists?time_range=short_term&limit=50',
      'https://api.spotify.com/v1/me/top/artists?time_range=medium_term&limit=50',
      'https://api.spotify.com/v1/me/top/artists?limit=50&offset=50&time_range=medium_term',
      'https://api.spotify.com/v1/me/top/artists?time_range=long_term&limit=50',
      'https://api.spotify.com/v1/me/player/recently-played?limit=50',
    ]);
    expect(t.log.every((l) => l.endsWith('|Bearer tok'))).toBe(true);
    const names = snap.artists.map((a) => a.name).sort();
    expect(names).toEqual(['', 'Boards of Canada', 'Beyoncé', 'Björk', 'Mono', 'Mono', 'Radiohead', 'Sigur Rós', 'The The'].sort());
  });

  it('never calls a next link that leaves the top-artists endpoint', async () => {
    const evil = { ...mediumOne, next: 'https://evil.example/v1/me/top/artists?offset=50' };
    const other = { ...mediumOne, next: 'https://api.spotify.com/v1/me/playlists' };
    for (const page of [evil, other]) {
      const routes = { ...happyRoutes(), 'time_range=medium_term': () => json(page) };
      const t = setup(routes);
      await t.provider.load();
      expect(t.log.some((l) => l.includes('evil.example') || l.includes('playlists'))).toBe(false);
    }
  });

  it('stops after two pages of one list even if Spotify keeps offering more', async () => {
    const endless = { items: parseTopArtists(short).artists.map((a) => ({ id: a.id, name: a.name })), next: 'https://api.spotify.com/v1/me/top/artists?offset=50' };
    const t = setup({ ...happyRoutes(), 'time_range=short_term': () => json(endless), 'offset=50': () => json(endless) });
    await t.provider.load();
    expect(t.log.filter((l) => l.includes('top/artists')).length).toBeLessThanOrEqual(2 + 2 + 2);
  });

  it('turns 429 into a rate-limit error with Spotify’s wait, and refuses further calls until it has passed', async () => {
    const t = setup({ 'time_range=short_term': () => new Response('', { status: 429, headers: { 'Retry-After': '7' } }) });
    await expect(t.provider.load()).rejects.toMatchObject({ kind: 'rate-limited', retryAfterMs: 7000 });
    expect(t.log).toHaveLength(1);
    // Still inside the wait: refused here, without another request to Spotify.
    t.clock.t += 3000;
    await expect(t.provider.load()).rejects.toMatchObject({ kind: 'rate-limited', retryAfterMs: 4000 });
    expect(t.log).toHaveLength(1);
    // After it: the request goes out again.
    t.clock.t += 5000;
    await expect(t.provider.load()).rejects.toMatchObject({ kind: 'rate-limited' });
    expect(t.log).toHaveLength(2);
  });

  it('falls back to a default wait when Retry-After is missing, hidden by CORS or nonsense, and caps a huge one', async () => {
    for (const [header, expected] of [[null, 30_000], ['soon', 30_000], ['-5', 30_000], ['999999', 3_600_000], ['0', 1000]] as const) {
      const headers: Record<string, string> = header === null ? {} : { 'Retry-After': header };
      const t = setup({ 'time_range=short_term': () => new Response('', { status: 429, headers }) });
      await expect(t.provider.load()).rejects.toMatchObject({ kind: 'rate-limited', retryAfterMs: expected });
    }
  });

  it('stops at its own limit before Spotify has to', async () => {
    const t = setup(happyRoutes());
    const tight = new RateLimiter(2, 60_000, () => t.clock.t);
    const p = createSpotifyProvider({ fetch: api(happyRoutes()).fetchFn, session: { getAccessToken: () => Promise.resolve('t') }, limiter: tight, now: () => 0 });
    await expect(p.load()).rejects.toMatchObject({ kind: 'rate-limited' });
  });

  it('renews the token once on a 401 and carries on', async () => {
    let first = true;
    const asked: boolean[] = [];
    const session: TokenSource = { getAccessToken: (o) => { asked.push(o?.forceRefresh === true); return Promise.resolve(o?.forceRefresh ? 'fresh' : 'stale'); } };
    const routes = { ...happyRoutes(), 'time_range=short_term': () => (first ? ((first = false), new Response('', { status: 401 })) : json(short)) };
    const t = setup(routes, session);
    await t.provider.load();
    expect(asked.slice(0, 2)).toEqual([false, true]);
    expect(t.log[0]).toMatch(/Bearer stale$/);
    expect(t.log[1]).toMatch(/Bearer fresh$/);
  });

  it('gives up with "unauthorised" when a fresh token is refused too (access revoked mid-session)', async () => {
    const t = setup({ 'time_range=short_term': () => new Response('', { status: 401 }) });
    await expect(t.provider.load()).rejects.toMatchObject({ kind: 'unauthorised' });
    expect(t.log).toHaveLength(2);
  });

  it('reports "unauthorised" when the session itself is gone, and does not call the API', async () => {
    const session: TokenSource = { getAccessToken: () => Promise.reject(Object.assign(new Error('x'), { kind: 'invalid-grant' })) };
    const t = setup(happyRoutes(), session);
    await expect(t.provider.load()).rejects.toMatchObject({ kind: 'unauthorised' });
    expect(t.log).toHaveLength(0);
  });

  it('reports a network problem while renewing as a network error, not a logout', async () => {
    const session: TokenSource = { getAccessToken: () => Promise.reject(Object.assign(new Error('x'), { kind: 'network' })) };
    const t = setup(happyRoutes(), session);
    await expect(t.provider.load()).rejects.toMatchObject({ kind: 'network' });
  });

  it('reports 403 (an account the app may not serve), 500 and a dead network', async () => {
    await expect(setup({ 'top/artists': () => new Response('', { status: 403 }) }).provider.load()).rejects.toMatchObject({ kind: 'forbidden' });
    await expect(setup({ 'top/artists': () => new Response('', { status: 500 }) }).provider.load()).rejects.toMatchObject({ kind: 'network' });
    const dead = createSpotifyProvider({ fetch: (() => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch, session: { getAccessToken: () => Promise.resolve('t') }, limiter: new RateLimiter(20, 60_000), now: () => 0 });
    await expect(dead.load()).rejects.toMatchObject({ kind: 'network' });
  });

  it('rejects a response that is not JSON or not a page', async () => {
    await expect(setup({ 'top/artists': () => new Response('<html>', { status: 200 }) }).provider.load()).rejects.toMatchObject({ kind: 'bad-response' });
    await expect(setup({ 'top/artists': () => json({ items: 'x' }) }).provider.load()).rejects.toMatchObject({ kind: 'bad-response' });
  });

  it('sends no cookies and no referrer', async () => {
    const seen: RequestInit[] = [];
    const p = createSpotifyProvider({ fetch: ((_u: string, init: RequestInit) => { seen.push(init); return Promise.resolve(json({ items: [] })); }) as unknown as typeof fetch, session: { getAccessToken: () => Promise.resolve('t') }, limiter: new RateLimiter(20, 60_000), now: () => 0 });
    await p.load();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((i) => i.credentials === 'omit' && i.referrerPolicy === 'no-referrer')).toBe(true);
  });

  it('copes with an empty library: three empty lists and no plays', async () => {
    const t = setup({ 'top/artists': () => json({ items: [], next: null }), 'recently-played': () => json({ items: [] }) });
    expect((await t.provider.load()).artists).toEqual([]);
  });
});
