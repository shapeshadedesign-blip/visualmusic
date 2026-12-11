import { SPOTIFY_AUTHORIZE_URL, SPOTIFY_TOKEN_URL, type SpotifyConfig } from '../config';
import { savePending } from './callback';
import { buildAuthorizeUrl, challengeS256, randomState, randomVerifier, type CryptoLike } from './pkce';

/** Why a login step failed. `invalid-grant` means the grant is over (revoked, expired or reused): sign in again. */
export type AuthErrorKind = 'invalid-grant' | 'network' | 'rate-limited' | 'bad-response' | 'signed-out';

export class AuthError extends Error {
  constructor(readonly kind: AuthErrorKind, message: string) {
    super(message);
    this.name = 'AuthError';
  }
}

interface Tokens {
  accessToken: string;
  refreshToken: string | null;
  /** The permissions Spotify says it granted. */
  scopes: readonly string[];
  /** ms since the epoch. */
  expiresAt: number;
}

export interface SessionDeps {
  fetch: typeof fetch;
  now: () => number;
  config: Pick<SpotifyConfig, 'clientId' | 'redirectUri'>;
  tokenUrl?: string;
  timeoutMs?: number;
}

/** A token is renewed this long before it runs out, so a request never leaves with one that expires on the way. */
export const REFRESH_SKEW_MS = 60_000;
const TIMEOUT_MS = 10_000;
const TOKEN_TEXT = /^[\x21-\x7E]{1,4096}$/;
const SCOPE_TEXT = /^[\x21-\x7E]+(?: [\x21-\x7E]+)*$/;

function parseTokens(body: unknown, now: number, keepRefresh: string | null, keepScopes: readonly string[]): Tokens {
  if (typeof body !== 'object' || body === null) throw new AuthError('bad-response', 'The token response was not an object');
  const b = body as Record<string, unknown>;
  const access = b.access_token;
  const type = b.token_type;
  const life = b.expires_in;
  if (typeof access !== 'string' || !TOKEN_TEXT.test(access)) throw new AuthError('bad-response', 'The token response had no usable access token');
  if (typeof type !== 'string' || type.toLowerCase() !== 'bearer') throw new AuthError('bad-response', 'The token type was not Bearer');
  if (typeof life !== 'number' || !Number.isFinite(life) || life < 1 || life > 86_400) throw new AuthError('bad-response', 'The token lifetime was not usable');
  let refresh = keepRefresh;
  if (b.refresh_token !== undefined) {
    if (typeof b.refresh_token !== 'string' || !TOKEN_TEXT.test(b.refresh_token)) throw new AuthError('bad-response', 'The refresh token was not usable');
    refresh = b.refresh_token;
  }
  // A refresh answer may leave the scope out, meaning "unchanged".
  let scopes = keepScopes;
  if (typeof b.scope === 'string' && b.scope.length <= 1024) scopes = b.scope === '' ? [] : SCOPE_TEXT.test(b.scope) ? b.scope.split(' ') : keepScopes;
  return { accessToken: access, refreshToken: refresh, scopes, expiresAt: now + life * 1000 };
}

/**
 * The visitor's tokens, held in a field of this object and nowhere else: not in storage, not in a cookie, not in a
 * log. A reload ends the session. Refreshing needs only the refresh token and the public client id.
 */
export class Session {
  private tokens: Tokens | null = null;
  private inflight: Promise<void> | null = null;
  /** Bumped by every clear(). A request that started before a clear must not hand its tokens to a session the visitor ended. */
  private generation = 0;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: SessionDeps) {}

  isSignedIn(): boolean {
    return this.tokens !== null;
  }

  /** Whether Spotify granted every one of these permissions to this login. */
  hasScopes(needed: readonly string[]): boolean {
    const have = this.tokens?.scopes ?? [];
    return needed.every((s) => have.includes(s));
  }

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  /** Trades the one-time code and the verifier for tokens. */
  async exchangeCode(code: string, verifier: string): Promise<void> {
    const generation = this.generation;
    const body = await this.post({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.deps.config.redirectUri,
      client_id: this.deps.config.clientId,
      code_verifier: verifier,
    });
    if (generation !== this.generation) throw new AuthError('signed-out', 'The session was ended while the login finished');
    this.tokens = parseTokens(body, this.deps.now(), null, []);
    this.emit();
  }

  /**
   * A token that is good for at least the next minute, renewed first if need be. With `forceRefresh` it is renewed
   * whatever its age (after the API answered 401). Simultaneous callers share one renewal.
   */
  async getAccessToken(opts: { forceRefresh?: boolean } = {}): Promise<string> {
    const stale = (): boolean => this.tokens !== null && (opts.forceRefresh === true || this.tokens.expiresAt - this.deps.now() < REFRESH_SKEW_MS);
    if (this.tokens === null) throw new AuthError('signed-out', 'Not signed in');
    if (stale()) {
      if (this.inflight === null) {
        this.inflight = this.refresh().finally(() => {
          this.inflight = null;
        });
      }
      await this.inflight;
    }
    if (this.tokens === null) throw new AuthError('signed-out', 'Not signed in');
    return this.tokens.accessToken;
  }

  /** Drops the tokens. The provider has no revoke call for this flow, so the visitor removes access on the provider's side. */
  clear(): void {
    this.generation++;
    if (this.tokens === null) return;
    this.tokens = null;
    this.emit();
  }

  private async refresh(): Promise<void> {
    const current = this.tokens;
    if (current === null) throw new AuthError('signed-out', 'Not signed in');
    if (current.refreshToken === null) {
      this.clear();
      throw new AuthError('invalid-grant', 'The session ended and there is no refresh token');
    }
    const generation = this.generation;
    let body: unknown;
    try {
      body = await this.post({ grant_type: 'refresh_token', refresh_token: current.refreshToken, client_id: this.deps.config.clientId });
    } catch (err) {
      // The grant is gone: stay signed out rather than keep a dead token. A network or server problem keeps the tokens for a retry.
      if (err instanceof AuthError && err.kind === 'invalid-grant') this.clear();
      throw err;
    }
    // Logged out while the request was out: drop the answer, so the session stays ended.
    if (generation !== this.generation) throw new AuthError('signed-out', 'The session was ended during a refresh');
    this.tokens = parseTokens(body, this.deps.now(), current.refreshToken, current.scopes);
  }

  private async post(form: Record<string, string>): Promise<unknown> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.deps.timeoutMs ?? TIMEOUT_MS);
    let res: Response;
    try {
      res = await this.deps.fetch(this.deps.tokenUrl ?? SPOTIFY_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form).toString(),
        signal: ctl.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
    } catch {
      throw new AuthError('network', 'The login service could not be reached');
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 429) throw new AuthError('rate-limited', 'The login service asked to slow down');
    if (res.status === 400 || res.status === 401) {
      let error = '';
      try {
        error = String(((await res.json()) as { error?: unknown }).error ?? '');
      } catch {
        // No readable body: treat a 400 as a dead grant all the same.
      }
      throw new AuthError('invalid-grant', error === '' ? 'The login was refused' : `The login was refused (${error.slice(0, 40)})`);
    }
    if (!res.ok) throw new AuthError('network', `The login service answered ${res.status}`);
    try {
      return await res.json();
    } catch {
      throw new AuthError('bad-response', 'The token response was not JSON');
    }
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }
}

export interface LoginDeps {
  crypto: CryptoLike;
  /** sessionStorage. It holds the verifier and `state` across the redirect, and nothing else. */
  store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  now: () => number;
  /** Sends the browser to the login page. */
  navigate: (url: string) => void;
  config: SpotifyConfig;
  /** Asks for these permissions instead of the ones in `config`. */
  scopes?: readonly string[];
}

export type LoginStart = { status: 'redirecting' } | { status: 'failed'; reason: 'storage-blocked' | 'crypto' };

/** Starts a login: makes the verifier and `state`, parks them in sessionStorage, and sends the browser to the provider. */
export async function beginLogin(deps: LoginDeps): Promise<LoginStart> {
  let verifier: string;
  let state: string;
  let challenge: string;
  try {
    verifier = randomVerifier(deps.crypto);
    state = randomState(deps.crypto);
    challenge = await challengeS256(verifier, deps.crypto);
  } catch {
    return { status: 'failed', reason: 'crypto' };
  }
  // Without somewhere to keep the verifier the callback could never finish, so do not leave the page.
  if (!savePending(deps.store, { state, verifier, startedAt: deps.now() })) return { status: 'failed', reason: 'storage-blocked' };
  deps.navigate(buildAuthorizeUrl({ authorizeUrl: SPOTIFY_AUTHORIZE_URL, clientId: deps.config.clientId, redirectUri: deps.config.redirectUri, scopes: deps.scopes ?? deps.config.scopes, state, challenge }));
  return { status: 'redirecting' };
}
