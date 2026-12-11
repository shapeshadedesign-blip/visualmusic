import { describe, expect, it } from 'vitest';
import type { Labels, LabelState } from '../data/labels';
import { PENDING_KEY, takePending, type BootCallback, type CallbackParams } from './auth/callback';
import type { CryptoLike } from './auth/pkce';
import { resolveSpotifyConfig } from './config';
import long from './fixtures/spotify-top-long.json';
import mediumOne from './fixtures/spotify-top-medium-page1.json';
import mediumTwo from './fixtures/spotify-top-medium-page2.json';
import recent from './fixtures/spotify-recently-played.json';
import short from './fixtures/spotify-top-short.json';
import { LibraryHost } from './host';
import type { GraphView } from './matcher';
import { LibraryRuntime, type RuntimeDeps } from './runtime';

const NAMES = ['rock music', 'post-rock', 'Radiohead', 'Björk', 'Sigur Rós', 'Boards of Canada', 'Mono', 'Mono', 'The The', 'Beyoncé'];
const KIND = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1];
const labels: Labels = { ids: NAMES.map((_, i) => `x:${i}`), mbids: NAMES.map(() => null), labels: NAMES };
const graph: GraphView = { count: NAMES.length, nodes: { kind: KIND, parent: [-1, 0, -1, -1, -1, -1, -1, -1, -1, -1], anchor: [-1, -1, 0, 1, 1, 1, 1, 1, 0, 0] } };

const ID = '0123456789abcdef0123456789abcdef';
const spotify = resolveSpotifyConfig({ VITE_SPOTIFY_CLIENT_ID: ID }, { origin: 'http://127.0.0.1:5173', protocol: 'http:', hostname: '127.0.0.1', port: '5173' }, '/');

function memoryStore() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}
/** What main.ts does at boot: read the callback and take the pending login from storage straight away. */
const boot = (store: ReturnType<typeof memoryStore>, params: CallbackParams): BootCallback => ({ params, pending: takePending(store, 1_000_000) });
const json = (b: unknown, status = 200): Response => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

function setup(over: Partial<RuntimeDeps> = {}, state: LabelState = { status: 'ready', labels }) {
  const store = memoryStore();
  const navigated: string[] = [];
  const requests: string[] = [];
  const fetchFn = ((url: string) => {
    requests.push(url);
    if (url.includes('/api/token')) return Promise.resolve(json({ access_token: 'tok', token_type: 'Bearer', expires_in: 3600, refresh_token: 'rt' }));
    if (url.includes('offset=50')) return Promise.resolve(json(mediumTwo));
    if (url.includes('medium_term')) return Promise.resolve(json(mediumOne));
    if (url.includes('short_term')) return Promise.resolve(json(short));
    if (url.includes('long_term')) return Promise.resolve(json(long));
    if (url.includes('recently-played')) return Promise.resolve(json(recent));
    return Promise.reject(new Error(`unexpected ${url}`));
  }) as unknown as typeof fetch;
  const names = { state, load: () => Promise.resolve() };
  const deps: RuntimeDeps = { graph, names, spotify, fetch: fetchFn, crypto: globalThis.crypto as unknown as CryptoLike, store, now: () => 1_000_000, navigate: (u) => void navigated.push(u), ...over };
  return { rt: new LibraryRuntime(deps), store, navigated, requests, deps };
}

describe('paste source', () => {
  it('matches a pasted list without any login or network', async () => {
    const t = setup();
    const out = await t.rt.loadPasted('Radiohead\nBjörk\nMono\nNobody\nrock music');
    expect(out.status).toBe('loaded');
    if (out.status !== 'loaded') return;
    expect(out.library.coverage).toEqual({ total: 5, matched: 2, genres: 1, ambiguous: 1, unmatched: 1, unnamed: 0 });
    expect(out.library.source).toBe('paste');
    expect(out.library.weights).toHaveLength(NAMES.length);
    expect(out.library.weights[2]).toBeGreaterThan(0);
    expect(t.requests).toEqual([]);
    expect(t.store.data.size).toBe(0);
  });

  it('fails on an empty list without matching', async () => {
    expect(await setup().rt.loadPasted('  \n ')).toEqual({ status: 'failed', reason: 'empty' });
  });

  it('says so when the names are not available, instead of matching against nothing', async () => {
    const t = setup({ names: { state: { status: 'failed', message: 'x' }, load: () => Promise.resolve() } });
    expect(await t.rt.loadPasted('Radiohead')).toEqual({ status: 'failed', reason: 'names-unavailable' });
  });

  it('waits for names that are still loading', async () => {
    const names = { state: { status: 'loading' } as LabelState, load: () => { names.state = { status: 'ready', labels }; return Promise.resolve(); } };
    const out = await setup({ names }).rt.loadPasted('Radiohead');
    expect(out.status).toBe('loaded');
  });
});

describe('Spotify login and load', () => {
  it('starts a login by parking the verifier and navigating to Spotify, and requests nothing', async () => {
    const t = setup();
    expect(await t.rt.startLogin()).toEqual({ status: 'redirecting' });
    expect(t.navigated).toHaveLength(1);
    expect(t.navigated[0]).toMatch(/^https:\/\/accounts\.spotify\.com\/authorize\?/);
    expect(t.store.data.has(PENDING_KEY)).toBe(true);
    expect(t.requests).toEqual([]);
  });

  it('completes the round trip: callback, tokens in memory, library from the fixtures', async () => {
    const t = setup();
    await t.rt.startLogin();
    const state = new URL(t.navigated[0] as string).searchParams.get('state') as string;
    expect(await t.rt.finishLogin(boot(t.store, { kind: 'code', code: 'abc', state }))).toEqual({ status: 'signed-in' });
    expect(t.rt.signedIn()).toBe(true);
    const out = await t.rt.loadSpotify();
    expect(out.status).toBe('loaded');
    if (out.status !== 'loaded') return;
    // Radiohead, Björk, Sigur Rós, Boards of Canada, The The and Beyoncé are on this tiny map; Mono is ambiguous (two entries, one name) and one artist has no name.
    expect(out.library.coverage).toEqual({ total: 9, matched: 6, genres: 0, ambiguous: 2, unmatched: 0, unnamed: 1 });
    // Nothing from Spotify, and no token, ever reaches storage.
    expect(JSON.stringify([...t.store.data])).not.toContain('tok');
    expect(t.store.data.size).toBe(0);
  });

  it('refuses a callback whose state does not match, and stays signed out', async () => {
    const t = setup();
    await t.rt.startLogin();
    expect(await t.rt.finishLogin(boot(t.store, { kind: 'code', code: 'abc', state: 'someone-elses-state' }))).toEqual({ status: 'failed', reason: 'state-mismatch' });
    expect(t.rt.signedIn()).toBe(false);
    expect(t.requests.some((r) => r.includes('/api/token'))).toBe(false);
  });

  it('will not load a library when signed out', async () => {
    expect(await setup().rt.loadSpotify()).toEqual({ status: 'failed', reason: 'signed-out' });
  });

  it('forgets the session on logout', async () => {
    const t = setup();
    await t.rt.startLogin();
    const state = new URL(t.navigated[0] as string).searchParams.get('state') as string;
    await t.rt.finishLogin(boot(t.store, { kind: 'code', code: 'abc', state }));
    t.rt.logout();
    expect(t.rt.signedIn()).toBe(false);
    expect(await t.rt.loadSpotify()).toEqual({ status: 'failed', reason: 'signed-out' });
  });

  it('reports a login that cannot start: blocked storage, no crypto, or a build without a client id', async () => {
    expect(await setup({ store: null }).rt.startLogin()).toEqual({ status: 'failed', reason: 'storage-blocked' });
    expect(await setup({ crypto: null }).rt.startLogin()).toEqual({ status: 'failed', reason: 'crypto' });
    const none = resolveSpotifyConfig({}, { origin: 'http://127.0.0.1:5173', protocol: 'http:', hostname: '127.0.0.1', port: '5173' }, '/');
    expect(await setup({ spotify: none }).rt.startLogin()).toEqual({ status: 'unavailable', reason: 'no-client-id' });
  });

  it('still reads and rejects a callback when the build has no login settings', async () => {
    const none = resolveSpotifyConfig({}, { origin: 'http://127.0.0.1:5173', protocol: 'http:', hostname: '127.0.0.1', port: '5173' }, '/');
    const t = setup({ spotify: none });
    expect(await t.rt.finishLogin(boot(t.store, { kind: 'error', error: 'access_denied', description: null }))).toEqual({ status: 'denied' });
    expect(await t.rt.finishLogin(boot(t.store, { kind: 'invalid' }))).toEqual({ status: 'failed', reason: 'tampered' });
    expect(await t.rt.finishLogin(boot(t.store, { kind: 'code', code: 'c', state: 's' }))).toEqual({ status: 'failed', reason: 'no-pending' });
  });

  it('forgets the tokens when Spotify ends the session, so signedIn() agrees with the panel', async () => {
    const t = setup();
    await t.rt.startLogin();
    const state = new URL(t.navigated[0] as string).searchParams.get('state') as string;
    const refused = ((url: string) => (url.includes('/api/token') ? Promise.resolve(json({ access_token: 'tok', token_type: 'Bearer', expires_in: 3600, refresh_token: 'rt' })) : Promise.resolve(new Response('', { status: 401 })))) as unknown as typeof fetch;
    const rt = new LibraryRuntime({ ...t.deps, fetch: refused });
    await rt.startLogin();
    const s2 = new URL(t.navigated[1] as string).searchParams.get('state') as string;
    expect(state).not.toBe(s2);
    await rt.finishLogin(boot(t.store, { kind: 'code', code: 'abc', state: s2 }));
    expect(rt.signedIn()).toBe(true);
    expect(await rt.loadSpotify()).toMatchObject({ status: 'failed', reason: 'unauthorised' });
    expect(rt.signedIn()).toBe(false);
    expect(await rt.loadSpotify()).toEqual({ status: 'failed', reason: 'signed-out' });
  });

  it('stays signed in after a failure that does not end the session', async () => {
    const t = setup();
    await t.rt.startLogin();
    const state = new URL(t.navigated[0] as string).searchParams.get('state') as string;
    const down = ((url: string) => (url.includes('/api/token') ? Promise.resolve(json({ access_token: 'tok', token_type: 'Bearer', expires_in: 3600, refresh_token: 'rt' })) : Promise.resolve(new Response('', { status: 500 })))) as unknown as typeof fetch;
    const rt = new LibraryRuntime({ ...t.deps, fetch: down });
    await rt.startLogin();
    await rt.finishLogin(boot(t.store, { kind: 'code', code: 'abc', state: new URL(t.navigated[1] as string).searchParams.get('state') as string }));
    expect(state).toBeTruthy();
    expect(await rt.loadSpotify()).toMatchObject({ status: 'failed', reason: 'network' });
    expect(rt.signedIn()).toBe(true);
  });

  it('passes a rate limit from Spotify through with the wait', async () => {
    const t = setup();
    await t.rt.startLogin();
    const state = new URL(t.navigated[0] as string).searchParams.get('state') as string;
    const limited = ((url: string) => (url.includes('/api/token') ? Promise.resolve(json({ access_token: 'tok', token_type: 'Bearer', expires_in: 3600, refresh_token: 'rt' })) : Promise.resolve(new Response('', { status: 429, headers: { 'Retry-After': '12' } })))) as unknown as typeof fetch;
    const rt = new LibraryRuntime({ ...t.deps, fetch: limited });
    await rt.startLogin();
    const s2 = new URL(t.navigated[1] as string).searchParams.get('state') as string;
    expect(state).not.toBe(s2);
    await rt.finishLogin(boot(t.store, { kind: 'code', code: 'abc', state: s2 }));
    expect(await rt.loadSpotify()).toEqual({ status: 'failed', reason: 'rate-limited', retryAfterMs: 12_000 });
  });
});

describe('playlists', () => {
  const aid = 'a'.repeat(22);
  const track = `spotify:track:${'t'.repeat(22)}`;
  const pid = 'p'.repeat(22);

  /** A fetch that answers the token call with the given scope, and the playlist calls. */
  function playlistFetch(scope: string | undefined, requests: { url: string; method: string }[]) {
    return ((url: string, init?: RequestInit) => {
      requests.push({ url, method: init?.method ?? 'GET' });
      if (url.includes('/api/token')) return Promise.resolve(json({ access_token: 'tok', token_type: 'Bearer', expires_in: 3600, refresh_token: 'rt', ...(scope === undefined ? {} : { scope }) }));
      if (url.includes('/albums/')) return Promise.resolve(json({ items: [{ uri: track }] }));
      if (url.endsWith('/me/playlists')) return Promise.resolve(json({ id: pid, external_urls: { spotify: `https://open.spotify.com/playlist/${pid}` } }, 201));
      if (url.endsWith('/items')) return Promise.resolve(json({ snapshot_id: 's' }, 201));
      return Promise.reject(new Error(`unexpected ${url}`));
    }) as unknown as typeof fetch;
  }

  async function signedIn(scope: string | undefined) {
    const requests: { url: string; method: string }[] = [];
    const t = setup({ fetch: playlistFetch(scope, requests) });
    await t.rt.startLogin({ playlist: 'public' });
    const state = new URL(t.navigated[0] as string).searchParams.get('state') as string;
    await t.rt.finishLogin(boot(t.store, { kind: 'code', code: 'abc', state }));
    return { ...t, requests };
  }

  it('asks for playlist permission only when told to', async () => {
    const plain = setup();
    await plain.rt.startLogin();
    expect(new URL(plain.navigated[0] as string).searchParams.get('scope')).toBe('user-top-read user-read-recently-played');
    const priv = setup();
    await priv.rt.startLogin({ playlist: 'private' });
    expect(new URL(priv.navigated[0] as string).searchParams.get('scope')).toBe('user-top-read user-read-recently-played playlist-modify-private');
    const pub = setup();
    await pub.rt.startLogin({ playlist: 'public' });
    expect(new URL(pub.navigated[0] as string).searchParams.get('scope')).toBe('user-top-read user-read-recently-played playlist-modify-private playlist-modify-public');
  });

  it('reports where the visitor stands: signed out, signed in without permission, or ready', async () => {
    expect(setup().rt.playlistAccess()).toBe('signed-out');
    expect((await signedIn(undefined)).rt.playlistAccess()).toBe('needs-permission');
    expect((await signedIn('user-top-read')).rt.playlistAccess()).toBe('needs-permission');
    expect((await signedIn('user-top-read playlist-modify-public')).rt.playlistAccess()).toBe('needs-permission');
    expect((await signedIn('user-top-read playlist-modify-private playlist-modify-public')).rt.playlistAccess()).toBe('ready');
  });

  it('is satisfied by private permission alone for a private playlist, and asks again only for a public one', async () => {
    const t = await signedIn('user-top-read playlist-modify-private');
    expect(t.rt.playlistAccess()).toBe('ready');
    expect(t.rt.playlistAccess('private')).toBe('ready');
    expect(t.rt.playlistAccess('public')).toBe('needs-permission');
    const before = t.requests.length;
    expect(await t.rt.createPlaylist({ name: 'Mix', isPublic: true, uris: [track] })).toEqual({ status: 'failed', reason: 'forbidden' });
    expect(t.requests).toHaveLength(before);
    expect(await t.rt.createPlaylist({ name: 'Mix', isPublic: false, uris: [track] })).toMatchObject({ status: 'done' });
  });

  it('says cancelled, not a network error, when a lookup is cancelled', async () => {
    const t = await signedIn('playlist-modify-private');
    const ctl = new AbortController();
    const row = { album: 0, title: 'x', year: null, spotifyId: aid, via: 0, reason: 'genre' as const, familiar: false };
    ctl.abort();
    expect(await t.rt.findTracks([row], 1, undefined, ctl.signal)).toEqual({ status: 'failed', reason: 'cancelled' });
  });

  it('will not create a playlist without permission, and sends nothing', async () => {
    const t = await signedIn('user-top-read');
    const before = t.requests.length;
    expect(await t.rt.createPlaylist({ name: 'Mix', isPublic: false, uris: [track] })).toEqual({ status: 'failed', reason: 'forbidden' });
    expect(t.requests).toHaveLength(before);
  });

  it('will not look up tracks or create anything when signed out', async () => {
    const t = setup();
    const row = { album: 0, title: 'x', year: null, spotifyId: aid, via: 0, reason: 'genre' as const, familiar: false };
    expect(await t.rt.findTracks([row], 1)).toEqual({ status: 'failed', reason: 'signed-out' });
    expect(await t.rt.createPlaylist({ name: 'Mix', isPublic: false, uris: [track] })).toEqual({ status: 'failed', reason: 'signed-out' });
    expect(t.requests).toEqual([]);
  });

  it('finds tracks, then creates the playlist and adds them, with the token never in storage', async () => {
    const t = await signedIn('playlist-modify-private playlist-modify-public');
    const row = { album: 0, title: 'x', year: null, spotifyId: aid, via: 0, reason: 'genre' as const, familiar: false };
    const found = await t.rt.findTracks([row], 1);
    expect(found).toMatchObject({ status: 'found', uris: [track], albums: 1, missing: 0 });
    const out = await t.rt.createPlaylist({ name: 'Mix', isPublic: false, uris: [track] });
    expect(out).toEqual({ status: 'done', url: `https://open.spotify.com/playlist/${pid}`, tracks: 1 });
    expect(t.requests.filter((r) => !r.url.includes('/api/token')).map((r) => `${r.method} ${r.url.replace('https://api.spotify.com/v1', '')}`)).toEqual([
      `GET /albums/${aid}/tracks?limit=1`,
      'POST /me/playlists',
      `POST /playlists/${pid}/items`,
    ]);
    expect(JSON.stringify([...t.store.data])).not.toContain('tok');
  });

  it('forgets the session when the add calls are refused, and still reports the playlist that exists', async () => {
    const requests: { url: string; method: string }[] = [];
    const base = playlistFetch('playlist-modify-private', requests);
    const fetchFn = ((url: string, init?: RequestInit) => (url.endsWith('/items') ? Promise.resolve(json({}, 401)) : (base as unknown as (u: string, i?: RequestInit) => Promise<Response>)(url, init))) as unknown as typeof fetch;
    const t = setup({ fetch: fetchFn });
    await t.rt.startLogin({ playlist: 'private' });
    await t.rt.finishLogin(boot(t.store, { kind: 'code', code: 'abc', state: new URL(t.navigated[0] as string).searchParams.get('state') as string }));
    expect(t.rt.signedIn()).toBe(true);
    const out = await t.rt.createPlaylist({ name: 'Mix', isPublic: false, uris: [track] });
    expect(out).toMatchObject({ status: 'partial', added: 0, of: 1, reason: 'unauthorised' });
    expect(t.rt.signedIn()).toBe(false);
    expect(t.rt.playlistAccess()).toBe('signed-out');
  });

  it('reports a create that fails without a clear refusal as uncertain, keeping the session', async () => {
    const requests: { url: string; method: string }[] = [];
    const base = playlistFetch('playlist-modify-private', requests);
    const fetchFn = ((url: string, init?: RequestInit) => (url.endsWith('/me/playlists') ? Promise.resolve(json({}, 503)) : (base as unknown as (u: string, i?: RequestInit) => Promise<Response>)(url, init))) as unknown as typeof fetch;
    const t = setup({ fetch: fetchFn });
    await t.rt.startLogin({ playlist: 'private' });
    await t.rt.finishLogin(boot(t.store, { kind: 'code', code: 'abc', state: new URL(t.navigated[0] as string).searchParams.get('state') as string }));
    expect(await t.rt.createPlaylist({ name: 'Mix', isPublic: false, uris: [track] })).toEqual({ status: 'uncertain' });
    expect(t.rt.signedIn()).toBe(true);
  });

  it('shares one rate limiter between the library and the playlist calls', async () => {
    const t = await signedIn('playlist-modify-private');
    const rows = Array.from({ length: 25 }, () => ({ album: 0, title: 'x', year: null, spotifyId: aid, via: 0, reason: 'genre' as const, familiar: false }));
    // Library calls and playlist calls draw on the same budget, so a long plan cannot run on top of a full library load.
    expect((await t.rt.findTracks(rows, 1)).status).toBe('found');
    const many = Array.from({ length: 80 }, () => rows[0] as (typeof rows)[number]);
    const out = await t.rt.findTracks(many, 1);
    expect(out).toMatchObject({ status: 'failed', reason: 'rate-limited' });
  });

  it('reports the albums as unavailable when the build gave it no album data to read', async () => {
    const t = setup();
    expect(await t.rt.planPlaylist([0], { limit: 10, perArtist: 2, newShare: 0.5 }, null)).toEqual({ status: 'failed', reason: 'albums-unavailable' });
  });
});

describe('LibraryHost', () => {
  it('loads the runtime on first use, not before, and gives the same answers', async () => {
    const t = setup();
    const host = new LibraryHost(t.deps);
    expect(host.signedIn()).toBe(false);
    expect(t.navigated).toHaveLength(0);
    expect((await host.loadPasted('Radiohead')).status).toBe('loaded');
    expect(await host.loadSpotify()).toEqual({ status: 'failed', reason: 'signed-out' });
    host.logout();
  });
});
