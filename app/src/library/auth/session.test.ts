import { describe, expect, it } from 'vitest';
import { PENDING_KEY } from './callback';
import { AuthError, beginLogin, REFRESH_SKEW_MS, Session } from './session';
import type { CryptoLike } from './pkce';

const config = { clientId: 'client1234567890ab', redirectUri: 'http://127.0.0.1:5173/' };

interface Call {
  url: string;
  form: URLSearchParams;
  init: RequestInit;
}

/** A token endpoint that answers from a queue and records what it was asked. */
function tokenEndpoint(replies: (Response | Error)[]) {
  const calls: Call[] = [];
  const fetchFn = ((url: string, init: RequestInit) => {
    calls.push({ url, form: new URLSearchParams(init.body as string), init });
    const next = replies.shift();
    if (next === undefined) throw new Error('no reply queued');
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const tokens = (access: string, over: Record<string, unknown> = {}) => ({ access_token: access, token_type: 'Bearer', expires_in: 3600, refresh_token: `r-${access}`, scope: 'user-top-read', ...over });

function make(replies: (Response | Error)[], start = 1_000_000) {
  const clock = { t: start };
  const ep = tokenEndpoint(replies);
  const session = new Session({ fetch: ep.fetchFn, now: () => clock.t, config });
  return { session, clock, ...ep };
}

describe('Session: code exchange', () => {
  it('trades the code and verifier for tokens, with the public client id and no secret', async () => {
    const t = make([json(tokens('a1'))]);
    await t.session.exchangeCode('the-code', 'v'.repeat(64));
    expect(t.session.isSignedIn()).toBe(true);
    const call = t.calls[0] as Call;
    expect(call.url).toBe('https://accounts.spotify.com/api/token');
    expect(Object.fromEntries(call.form)).toEqual({ grant_type: 'authorization_code', code: 'the-code', redirect_uri: config.redirectUri, client_id: config.clientId, code_verifier: 'v'.repeat(64) });
    expect(call.init.credentials).toBe('omit');
    expect(call.init.referrerPolicy).toBe('no-referrer');
    expect(await t.session.getAccessToken()).toBe('a1');
  });

  it('is refused cleanly when the code is bad: stays signed out', async () => {
    const t = make([json({ error: 'invalid_grant' }, 400)]);
    await expect(t.session.exchangeCode('c', 'v'.repeat(64))).rejects.toMatchObject({ kind: 'invalid-grant' });
    expect(t.session.isSignedIn()).toBe(false);
  });

  it.each([
    ['not an object', json('nope')],
    ['no access token', json({ token_type: 'Bearer', expires_in: 3600 })],
    ['an access token with spaces', json(tokens('has space'))],
    ['the wrong token type', json(tokens('a', { token_type: 'MAC' }))],
    ['a lifetime of zero', json(tokens('a', { expires_in: 0 }))],
    ['a lifetime that is a string', json(tokens('a', { expires_in: '3600' }))],
    ['a lifetime of a year', json(tokens('a', { expires_in: 31_536_000 }))],
    ['a refresh token that is a number', json(tokens('a', { refresh_token: 5 }))],
    ['a body that is not JSON', new Response('<html>', { status: 200 })],
  ])('rejects a token response with %s', async (_name, reply) => {
    const t = make([reply]);
    await expect(t.session.exchangeCode('c', 'v'.repeat(64))).rejects.toMatchObject({ kind: 'bad-response' });
    expect(t.session.isSignedIn()).toBe(false);
  });

  it('reports an unreachable service, a 5xx and a 429 differently', async () => {
    await expect(make([new TypeError('failed')]).session.exchangeCode('c', 'v'.repeat(64))).rejects.toMatchObject({ kind: 'network' });
    await expect(make([new Response('', { status: 503 })]).session.exchangeCode('c', 'v'.repeat(64))).rejects.toMatchObject({ kind: 'network' });
    await expect(make([new Response('', { status: 429 })]).session.exchangeCode('c', 'v'.repeat(64))).rejects.toMatchObject({ kind: 'rate-limited' });
  });
});

describe('Session: expiry and refresh', () => {
  it('serves the same token until a minute before it expires, then renews it', async () => {
    const t = make([json(tokens('a1', { expires_in: 3600 })), json(tokens('a2'))]);
    await t.session.exchangeCode('c', 'v'.repeat(64));
    t.clock.t += 3600_000 - REFRESH_SKEW_MS - 1000;
    expect(await t.session.getAccessToken()).toBe('a1');
    expect(t.calls).toHaveLength(1);
    t.clock.t += 2000;
    expect(await t.session.getAccessToken()).toBe('a2');
    expect(t.calls).toHaveLength(2);
    expect(Object.fromEntries((t.calls[1] as Call).form)).toEqual({ grant_type: 'refresh_token', refresh_token: 'r-a1', client_id: config.clientId });
  });

  it('keeps the old refresh token when a refresh does not return a new one', async () => {
    const t = make([json(tokens('a1')), json(tokens('a2', { refresh_token: undefined })), json(tokens('a3'))]);
    await t.session.exchangeCode('c', 'v'.repeat(64));
    await t.session.getAccessToken({ forceRefresh: true });
    await t.session.getAccessToken({ forceRefresh: true });
    expect((t.calls[2] as Call).form.get('refresh_token')).toBe('r-a1');
  });

  it('shares one renewal between simultaneous callers', async () => {
    const t = make([json(tokens('a1')), json(tokens('a2'))]);
    await t.session.exchangeCode('c', 'v'.repeat(64));
    t.clock.t += 3600_000;
    const [x, y, z] = await Promise.all([t.session.getAccessToken(), t.session.getAccessToken(), t.session.getAccessToken()]);
    expect([x, y, z]).toEqual(['a2', 'a2', 'a2']);
    expect(t.calls).toHaveLength(2);
  });

  it('renews on demand after the API refused a token that looked valid', async () => {
    const t = make([json(tokens('a1')), json(tokens('a2'))]);
    await t.session.exchangeCode('c', 'v'.repeat(64));
    expect(await t.session.getAccessToken({ forceRefresh: true })).toBe('a2');
  });

  it('signs out when the refresh token is revoked (invalid_grant) and says so', async () => {
    const t = make([json(tokens('a1')), json({ error: 'invalid_grant' }, 400)]);
    await t.session.exchangeCode('c', 'v'.repeat(64));
    t.clock.t += 3600_000;
    await expect(t.session.getAccessToken()).rejects.toMatchObject({ kind: 'invalid-grant' });
    expect(t.session.isSignedIn()).toBe(false);
    await expect(t.session.getAccessToken()).rejects.toMatchObject({ kind: 'signed-out' });
  });

  it('stays signed in when a refresh fails for a network reason, and succeeds on the next try', async () => {
    const t = make([json(tokens('a1')), new TypeError('offline'), json(tokens('a2'))]);
    await t.session.exchangeCode('c', 'v'.repeat(64));
    t.clock.t += 3600_000;
    await expect(t.session.getAccessToken()).rejects.toMatchObject({ kind: 'network' });
    expect(t.session.isSignedIn()).toBe(true);
    expect(await t.session.getAccessToken()).toBe('a2');
  });

  it('signs out at expiry when it never had a refresh token', async () => {
    const t = make([json(tokens('a1', { refresh_token: undefined }))]);
    await t.session.exchangeCode('c', 'v'.repeat(64));
    t.clock.t += 3600_000;
    await expect(t.session.getAccessToken()).rejects.toBeInstanceOf(AuthError);
    expect(t.session.isSignedIn()).toBe(false);
  });

  it('is not signed in before any exchange, and after clear()', async () => {
    const t = make([json(tokens('a1'))]);
    await expect(t.session.getAccessToken()).rejects.toMatchObject({ kind: 'signed-out' });
    await t.session.exchangeCode('c', 'v'.repeat(64));
    let changes = 0;
    t.session.onChange(() => changes++);
    t.session.clear();
    t.session.clear();
    expect(t.session.isSignedIn()).toBe(false);
    expect(changes).toBe(1);
  });
});

describe('Session: granted permissions', () => {
  it('knows which permissions Spotify granted, and none before login or after clear()', async () => {
    const t = make([json(tokens('a1', { scope: 'user-top-read playlist-modify-private' }))]);
    expect(t.session.hasScopes([])).toBe(true);
    expect(t.session.hasScopes(['user-top-read'])).toBe(false);
    await t.session.exchangeCode('c', 'v'.repeat(64));
    expect(t.session.hasScopes(['user-top-read'])).toBe(true);
    expect(t.session.hasScopes(['user-top-read', 'playlist-modify-private'])).toBe(true);
    expect(t.session.hasScopes(['playlist-modify-public'])).toBe(false);
    t.session.clear();
    expect(t.session.hasScopes(['user-top-read'])).toBe(false);
  });

  it('keeps the permissions through a refresh that does not name them, and takes new ones when it does', async () => {
    const t = make([json(tokens('a1', { scope: 'x y' })), json(tokens('a2', { scope: undefined })), json(tokens('a3', { scope: 'x y z' }))]);
    await t.session.exchangeCode('c', 'v'.repeat(64));
    await t.session.getAccessToken({ forceRefresh: true });
    expect(t.session.hasScopes(['x', 'y'])).toBe(true);
    await t.session.getAccessToken({ forceRefresh: true });
    expect(t.session.hasScopes(['z'])).toBe(true);
  });

  it('treats a missing or malformed scope as none granted, not as everything', async () => {
    const none = make([json(tokens('a1', { scope: undefined }))]);
    await none.session.exchangeCode('c', 'v'.repeat(64));
    expect(none.session.hasScopes(['user-top-read'])).toBe(false);
    const odd = make([json(tokens('a1', { scope: 'a  b\n' }))]);
    await odd.session.exchangeCode('c', 'v'.repeat(64));
    expect(odd.session.hasScopes(['a'])).toBe(false);
  });
});

describe('Session: clear during a request', () => {
  /** A token endpoint whose replies are released by hand. */
  function gated() {
    const gates: ((r: Response) => void)[] = [];
    const calls: string[] = [];
    const fetchFn = ((_u: string, init: RequestInit) => {
      calls.push(String(init.body));
      return new Promise<Response>((resolve) => gates.push(resolve));
    }) as unknown as typeof fetch;
    const clock = { t: 1_000_000 };
    return { session: new Session({ fetch: fetchFn, now: () => clock.t, config }), gates, calls, clock };
  }

  it('clear during refresh stays signed out, for the caller and for everyone sharing the refresh', async () => {
    const g = gated();
    const first = g.session.exchangeCode('c', 'v'.repeat(64));
    (g.gates[0] as (r: Response) => void)(json(tokens('a1')));
    await first;
    g.clock.t += 3600_000;
    const a = g.session.getAccessToken();
    const b = g.session.getAccessToken();
    const settled = Promise.allSettled([a, b]);
    g.session.clear();
    (g.gates[1] as (r: Response) => void)(json(tokens('a2')));
    const results = await settled;
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(g.session.isSignedIn()).toBe(false);
    await expect(g.session.getAccessToken()).rejects.toMatchObject({ kind: 'signed-out' });
    expect(g.calls).toHaveLength(2);
  });

  it('a login that finishes after clear() does not sign the visitor in', async () => {
    const g = gated();
    const pending = g.session.exchangeCode('c', 'v'.repeat(64));
    g.session.clear();
    (g.gates[0] as (r: Response) => void)(json(tokens('a1')));
    await expect(pending).rejects.toMatchObject({ kind: 'signed-out' });
    expect(g.session.isSignedIn()).toBe(false);
  });

  it('a session that is signed in again after a clear is not affected by an older refresh', async () => {
    const g = gated();
    const first = g.session.exchangeCode('c', 'v'.repeat(64));
    (g.gates[0] as (r: Response) => void)(json(tokens('a1')));
    await first;
    g.clock.t += 3600_000;
    const stale = g.session.getAccessToken().catch(() => 'dropped');
    g.session.clear();
    const second = g.session.exchangeCode('c2', 'v'.repeat(64));
    (g.gates[2] as (r: Response) => void)(json(tokens('b1')));
    await second;
    (g.gates[1] as (r: Response) => void)(json(tokens('stale')));
    expect(await stale).toBe('dropped');
    expect(await g.session.getAccessToken()).toBe('b1');
  });
});

describe('beginLogin', () => {
  const real = globalThis.crypto as unknown as CryptoLike;
  function memoryStore() {
    const data = new Map<string, string>();
    return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
  }
  const cfg = { clientId: config.clientId, redirectUri: config.redirectUri, scopes: ['user-top-read'] };

  it('parks the verifier and state in storage, then sends the browser to the login page', async () => {
    const store = memoryStore();
    const urls: string[] = [];
    const out = await beginLogin({ crypto: real, store, now: () => 5, navigate: (u) => void urls.push(u), config: cfg });
    expect(out).toEqual({ status: 'redirecting' });
    const saved = JSON.parse(store.data.get(PENDING_KEY) as string) as { state: string; verifier: string };
    const url = new URL(urls[0] as string);
    expect(url.searchParams.get('state')).toBe(saved.state);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(urls[0]).not.toContain(saved.verifier);
    expect(store.data.size).toBe(1);
  });

  it('does not leave the page when storage is blocked, because the callback could never finish', async () => {
    const urls: string[] = [];
    const blocked = { getItem: () => null, setItem: () => { throw new DOMException('no', 'SecurityError'); }, removeItem: () => undefined };
    expect(await beginLogin({ crypto: real, store: blocked, now: () => 5, navigate: (u) => void urls.push(u), config: cfg })).toEqual({ status: 'failed', reason: 'storage-blocked' });
    expect(await beginLogin({ crypto: real, store: null, now: () => 5, navigate: (u) => void urls.push(u), config: cfg })).toEqual({ status: 'failed', reason: 'storage-blocked' });
    expect(urls).toHaveLength(0);
  });

  it('does not leave the page when the browser cannot hash', async () => {
    const urls: string[] = [];
    const broken: CryptoLike = { getRandomValues: real.getRandomValues.bind(real), subtle: { digest: () => Promise.reject(new Error('no subtle')) } };
    expect(await beginLogin({ crypto: broken, store: memoryStore(), now: () => 5, navigate: (u) => void urls.push(u), config: cfg })).toEqual({ status: 'failed', reason: 'crypto' });
    expect(urls).toHaveLength(0);
  });
});
