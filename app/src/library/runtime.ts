import type { Labels, LabelStore } from '../data/labels';
import type { Manifest } from '../data/types';
import { loadAlbums } from '../listen/loadAlbums';
import type { AlbumData } from '../listen/albumData';
import { RateLimiter } from '../listen/rateLimiter';
import { handleCallback, type BootCallback, type CallbackOutcome } from './auth/callback';
import type { CryptoLike } from './auth/pkce';
import { beginLogin, Session, type LoginStart } from './auth/session';
import { playlistScopes, type ConfigProblem, type ConfigResult, type Visibility } from './config';
import type { LoadFailureReason } from './messages';
import { buildMatchIndex, matchLibrary, rollupGenres, type GraphView, type MatchIndex } from './matcher';
import { createPasteProvider, parsePastedList } from './paste';
import { planPlaylist, type PlanItem, type PlanReason, type PlannerGraph } from './playlist/planner';
import { findTracks, publishPlaylist, SPOTIFY_ID, type FoundTracks, type PublishOutcome } from './playlist/publish';
import { createSpotifyClient, createSpotifyProvider, SpotifyError, type SpotifyErrorKind } from './providers/spotify';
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

/** One album in a playlist plan, with what the panel needs to show it and the tracks lookup needs to find it. */
export interface PlanRow {
  album: number;
  title: string;
  year: number | null;
  spotifyId: string;
  /** The artist or genre node the album was found through. */
  via: number;
  reason: PlanReason;
  familiar: boolean;
}

export interface PlanRequest {
  limit: number;
  perArtist: number;
  newShare: number;
}

export type PlanOutcome =
  | { status: 'ok'; rows: PlanRow[]; short: boolean; truncated: boolean }
  | { status: 'failed'; reason: 'albums-unavailable' | 'nothing-found' };

export type TracksOutcome = ({ status: 'found' } & FoundTracks) | { status: 'failed'; reason: SpotifyErrorKind | 'signed-out' | 'cancelled'; retryAfterMs?: number };

/** Where a visitor stands for creating a playlist. */
export type PlaylistAccess = 'signed-out' | 'needs-permission' | 'ready';

export interface PlaylistDeps {
  graph: PlannerGraph;
  /** Where the data files are served from (the albums file sits beside the bundle). */
  base: string;
  bundle: Manifest;
}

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
  /** What playlists need beyond the library. Without it, planning reports the albums as unavailable. */
  playlist?: PlaylistDeps;
}

/**
 * Everything behind the Account panel: login, the Spotify provider, the paste source and matching. Loaded by dynamic
 * import the first time any of it is used, so a visitor who never opens it downloads none of this code.
 */
export class LibraryRuntime {
  private readonly session: Session | null;
  private readonly limiter: RateLimiter;
  private albums: Promise<AlbumData | null> | null = null;
  private index: MatchIndex | null = null;
  private indexFor: Labels | null = null;

  constructor(private readonly deps: RuntimeDeps) {
    // One limiter for everything this page asks of Spotify, so a 429 cools down all of it. A library load makes about 7 calls
    // and a playlist about 45 (one per album, then the create and add calls); 60 a minute covers both and still stops a
    // stuck retry loop early.
    this.limiter = new RateLimiter(60, 60_000, deps.now);
    this.session = deps.spotify.ok
      ? new Session({ fetch: deps.fetch, now: deps.now, config: { clientId: deps.spotify.config.clientId, redirectUri: deps.spotify.config.redirectUri } })
      : null;
  }

  signedIn(): boolean {
    return this.session?.isSignedIn() ?? false;
  }

  /** Whether this login may create a playlist of the given kind. Private is the default; public is a separate permission. */
  playlistAccess(visibility: Visibility = 'private'): PlaylistAccess {
    if (this.session === null || !this.session.isSignedIn()) return 'signed-out';
    return this.session.hasScopes(playlistScopes(visibility).need) ? 'ready' : 'needs-permission';
  }

  /** `playlist` asks for permission to create playlists of that kind as well, which is a separate step the visitor chooses. */
  async startLogin(opts: { playlist?: Visibility } = {}): Promise<StartOutcome> {
    const cfg = this.deps.spotify;
    if (!cfg.ok) return { status: 'unavailable', ...(cfg.reason === 'wrong-origin' ? { reason: cfg.reason, open: cfg.open } : { reason: cfg.reason }) } as StartOutcome;
    if (this.deps.crypto === null) return { status: 'failed', reason: 'crypto' };
    return beginLogin({
      crypto: this.deps.crypto,
      store: this.deps.store,
      now: this.deps.now,
      navigate: this.deps.navigate,
      config: cfg.config,
      ...(opts.playlist ? { scopes: [...cfg.config.scopes, ...playlistScopes(opts.playlist).ask] } : {}),
    });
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

  private albumData(): Promise<AlbumData | null> {
    const p = this.deps.playlist;
    if (!p) return Promise.resolve(null);
    this.albums ??= loadAlbums(p.base, p.bundle, this.deps.fetch).then((r) => {
      // Only a success is kept: a failure may be a passing network problem, so the next try asks again.
      if (r.status !== 'ready') this.albums = null;
      return r.status === 'ready' ? r.data : null;
    });
    return this.albums;
  }

  /**
   * Plans albums for a selection. Local: it reads the album data (a file beside the bundle) and nothing from Spotify.
   * Only albums with a Spotify id are considered, since those are the only ones a Spotify playlist can use.
   */
  async planPlaylist(selection: readonly number[], req: PlanRequest, library: ArrayLike<number> | null): Promise<PlanOutcome> {
    const albums = await this.albumData();
    const p = this.deps.playlist;
    if (albums === null || !p) return { status: 'failed', reason: 'albums-unavailable' };
    const result = planPlaylist(p.graph, albums, selection, {
      limit: req.limit,
      perArtist: req.perArtist,
      newShare: req.newShare,
      usable: (a) => typeof albums.spotify[a] === 'string' && SPOTIFY_ID.test(albums.spotify[a] as string),
      ...(library ? { library } : {}),
    });
    if (result.items.length === 0) return { status: 'failed', reason: 'nothing-found' };
    const rows = result.items.map((i: PlanItem): PlanRow => ({
      album: i.album,
      title: albums.title[i.album] as string,
      year: albums.year[i.album] as number | null,
      spotifyId: albums.spotify[i.album] as string,
      via: i.via,
      reason: i.reason,
      familiar: i.familiar,
    }));
    return { status: 'ok', rows, short: result.short, truncated: result.truncated };
  }

  private spotifyApi() {
    if (this.session === null) return null;
    return { client: createSpotifyClient({ fetch: this.deps.fetch, session: this.session, limiter: this.limiter, now: this.deps.now }) };
  }

  /** Asks Spotify for the opening tracks of each planned album. Reads the public catalogue; needs a login but not playlist permission. */
  async findTracks(rows: readonly PlanRow[], perAlbum: number, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<TracksOutcome> {
    const api = this.spotifyApi();
    if (api === null || !this.session?.isSignedIn()) return { status: 'failed', reason: 'signed-out' };
    try {
      const found = await findTracks(api, rows.map((r) => r.spotifyId), perAlbum, { ...(onProgress ? { onProgress } : {}), ...(signal ? { signal } : {}) });
      return { status: 'found', ...found };
    } catch (err) {
      // A cancel surfaces as a network error from the lookups; say what it was.
      if (signal?.aborted) return { status: 'failed', reason: 'cancelled' };
      if (err instanceof SpotifyError) {
        if (err.kind === 'unauthorised') this.session.clear();
        return { status: 'failed', reason: err.kind, ...(err.retryAfterMs === undefined ? {} : { retryAfterMs: err.retryAfterMs }) };
      }
      return { status: 'failed', reason: 'network' };
    }
  }

  /** Creates the playlist and adds the tracks. Only after the visitor confirmed; needs the playlist permission. */
  async createPlaylist(input: { name: string; isPublic: boolean; uris: readonly string[] }, signal?: AbortSignal): Promise<PublishOutcome | { status: 'failed'; reason: 'signed-out' }> {
    const api = this.spotifyApi();
    if (api === null || !this.session?.isSignedIn()) return { status: 'failed', reason: 'signed-out' };
    if (this.playlistAccess(input.isPublic ? 'public' : 'private') !== 'ready') return { status: 'failed', reason: 'forbidden' };
    const out = await publishPlaylist(api, input, signal);
    if ((out.status === 'failed' || out.status === 'partial') && out.reason === 'unauthorised') this.session.clear();
    return out;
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
