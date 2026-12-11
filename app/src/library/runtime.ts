import type { Labels, LabelStore } from '../data/labels';
import { RateLimiter } from '../listen/rateLimiter';
import { handleCallback, type BootCallback, type CallbackOutcome } from './auth/callback';
import type { CryptoLike } from './auth/pkce';
import { beginLogin, Session, type LoginStart } from './auth/session';
import type { ConfigProblem, ConfigResult } from './config';
import type { LoadFailureReason } from './messages';
import { buildMatchIndex, matchLibrary, rollupGenres, type GraphView, type MatchIndex } from './matcher';
import { createPasteProvider, parsePastedList } from './paste';
import { createSpotifyProvider, SpotifyError } from './providers/spotify';
import type { Coverage, LibraryProvider, LibrarySnapshot, LibrarySource } from './types';

/** A library after matching. Held in memory only; nothing in it is ever written to storage. */
export interface LoadedLibrary {
  source: LibrarySource;
  takenAt: number;
  coverage: Coverage;
  /** One intensity per node, 0 to 1, for the library lens. */
  weights: Float32Array;
  /** A pasted list was longer than the limit and was cut. */
  truncated: boolean;
}

export type LoadOutcome = { status: 'loaded'; library: LoadedLibrary } | { status: 'failed'; reason: LoadFailureReason; retryAfterMs?: number };

export type StartOutcome = LoginStart | ({ status: 'unavailable' } & ConfigProblem);

export interface RuntimeDeps {
  graph: GraphView;
  names: Pick<LabelStore, 'load' | 'state'>;
  spotify: ConfigResult;
  fetch: typeof fetch;
  crypto: CryptoLike | null;
  /** sessionStorage: holds only the PKCE verifier and `state` across the redirect. */
  store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  now: () => number;
  navigate: (url: string) => void;
}

/**
 * Everything behind the Account panel: login, the Spotify provider, the paste source and matching. Loaded by dynamic
 * import the first time any of it is used, so a visitor who never opens it downloads none of this code.
 */
export class LibraryRuntime {
  private readonly session: Session | null;
  private readonly limiter: RateLimiter;
  private index: MatchIndex | null = null;
  private indexFor: Labels | null = null;

  constructor(private readonly deps: RuntimeDeps) {
    // A load makes about 7 calls; 20 a minute is far inside what Spotify allows an app and stops a stuck retry loop early.
    this.limiter = new RateLimiter(20, 60_000, deps.now);
    this.session = deps.spotify.ok
      ? new Session({ fetch: deps.fetch, now: deps.now, config: { clientId: deps.spotify.config.clientId, redirectUri: deps.spotify.config.redirectUri } })
      : null;
  }

  signedIn(): boolean {
    return this.session?.isSignedIn() ?? false;
  }

  async startLogin(): Promise<StartOutcome> {
    const cfg = this.deps.spotify;
    if (!cfg.ok) return { status: 'unavailable', ...(cfg.reason === 'wrong-origin' ? { reason: cfg.reason, open: cfg.open } : { reason: cfg.reason }) } as StartOutcome;
    if (this.deps.crypto === null) return { status: 'failed', reason: 'crypto' };
    return beginLogin({ crypto: this.deps.crypto, store: this.deps.store, now: this.deps.now, navigate: this.deps.navigate, config: cfg.config });
  }

  /** Finishes a login from the callback boot read (the address is already stripped and the pending login already taken). */
  finishLogin(boot: BootCallback): Promise<CallbackOutcome> {
    // Without login settings no code can be traded, but the address is still read, checked and spent the same way.
    const session = this.session ?? { exchangeCode: () => Promise.reject(new Error('Spotify login is not set up')) };
    return handleCallback(boot.params, boot.pending, { session });
  }

  async loadSpotify(): Promise<LoadOutcome> {
    if (this.session === null || !this.session.isSignedIn()) return { status: 'failed', reason: 'signed-out' };
    const provider = createSpotifyProvider({ fetch: this.deps.fetch, session: this.session, limiter: this.limiter, now: this.deps.now });
    const out = await this.load(provider, false);
    // Spotify ended the session (a refused token, or no way to renew it): forget the tokens too, so nothing is left in memory and signedIn() agrees with the panel.
    if (out.status === 'failed' && out.reason === 'unauthorised') this.session.clear();
    return out;
  }

  async loadPasted(text: string): Promise<LoadOutcome> {
    const parsed = parsePastedList(text);
    if (parsed.names.length === 0) return { status: 'failed', reason: 'empty' };
    return this.load(createPasteProvider(text, this.deps.now), true, parsed.truncated);
  }

  logout(): void {
    this.session?.clear();
  }

  private async matchIndex(): Promise<MatchIndex | null> {
    await this.deps.names.load();
    const s = this.deps.names.state;
    if (s.status !== 'ready') return null;
    if (this.index === null || this.indexFor !== s.labels) {
      this.index = buildMatchIndex(s.labels, this.deps.graph.nodes.kind);
      this.indexFor = s.labels;
    }
    return this.index;
  }

  private async load(provider: LibraryProvider, genreLines: boolean, truncated = false): Promise<LoadOutcome> {
    let snapshot: LibrarySnapshot;
    try {
      snapshot = await provider.load();
    } catch (err) {
      if (err instanceof SpotifyError) return { status: 'failed', reason: err.kind, retryAfterMs: err.retryAfterMs };
      return { status: 'failed', reason: 'network' };
    }
    const index = await this.matchIndex();
    if (index === null) return { status: 'failed', reason: 'names-unavailable' };
    const match = matchLibrary(snapshot, index, { genreLines });
    return {
      status: 'loaded',
      library: { source: snapshot.source, takenAt: snapshot.takenAt, coverage: match.coverage, weights: rollupGenres(this.deps.graph, match), truncated },
    };
  }
}
