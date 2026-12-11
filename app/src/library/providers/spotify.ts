import type { RateLimiter } from '../../listen/rateLimiter';
import { validId } from '../../listen/platforms';
import { SPOTIFY_API } from '../config';
import { MAX_NAME_LENGTH } from '../text';
import type { LibraryArtist, LibraryProvider, LibrarySnapshot } from '../types';

export type SpotifyErrorKind =
  /** Too many requests, here or at Spotify. `retryAfterMs` says how long to wait. */
  | 'rate-limited'
  /** The token was refused and a fresh one did not help, or the session is gone: log in again. */
  | 'unauthorised'
  /** Signed in, but Spotify will not serve this account (for example an app still in development mode that this account is not listed on). */
  | 'forbidden'
  | 'network'
  | 'bad-response';

export class SpotifyError extends Error {
  constructor(readonly kind: SpotifyErrorKind, message: string, readonly retryAfterMs?: number) {
    super(message);
    this.name = 'SpotifyError';
  }
}

/** Only what the provider needs of a session. */
export interface TokenSource {
  getAccessToken(opts?: { forceRefresh?: boolean }): Promise<string>;
}

export interface SpotifyDeps {
  fetch: typeof fetch;
  session: TokenSource;
  /** Shared with the rest of the app's outbound calls, so a burst here cannot start a 429. */
  limiter: RateLimiter;
  now: () => number;
  apiBase?: string;
  timeoutMs?: number;
}

export type TimeRange = 'short_term' | 'medium_term' | 'long_term';
export const TIME_RANGES: readonly { range: TimeRange; origin: string }[] = [
  { range: 'short_term', origin: 'top-short' },
  { range: 'medium_term', origin: 'top-medium' },
  { range: 'long_term', origin: 'top-long' },
];

const PAGE_SIZE = 50;
/** Spotify serves the top lists in pages; two pages cover what it holds (about 100 artists a range). */
const MAX_PAGES = 2;
const TIMEOUT_MS = 10_000;
/** Used when Spotify says "wait" without saying how long, or the header is hidden from the page by CORS. */
const DEFAULT_RETRY_MS = 30_000;
const MAX_RETRY_MS = 3_600_000;
/** What each recent play adds to an artist, against up to 1 for the top of a top list. */
const RECENT_PLAY_WEIGHT = 0.05;

export interface ParsedArtist {
  id: string;
  name: string;
}

function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const text = raw.replace(/[\u0000-\u001F\u007F-\u009F‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > MAX_NAME_LENGTH ? text.slice(0, MAX_NAME_LENGTH) : text;
}

/** An artist object from the API, or null when its id is not a Spotify id. A missing or odd name becomes "", which counts as unnamed. */
function parseArtist(raw: unknown): ParsedArtist | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const a = raw as { id?: unknown; name?: unknown };
  const id = validId('spotify', a.id);
  return id === null ? null : { id, name: cleanName(a.name) };
}

/** One page of /me/top/artists. Items that fail validation are dropped; a body that is not a page at all is an error. */
export function parseTopArtists(body: unknown): { artists: ParsedArtist[]; next: string | null } {
  if (typeof body !== 'object' || body === null || !Array.isArray((body as { items?: unknown }).items)) throw new SpotifyError('bad-response', 'Top artists were not a list');
  const b = body as { items: unknown[]; next?: unknown };
  const artists: ParsedArtist[] = [];
  for (const item of b.items) {
    const a = parseArtist(item);
    if (a) artists.push(a);
  }
  return { artists, next: typeof b.next === 'string' ? b.next : null };
}

/** The artists of each track in /me/player/recently-played, one entry per play (an artist played twice appears twice). */
export function parseRecentlyPlayed(body: unknown): ParsedArtist[] {
  if (typeof body !== 'object' || body === null || !Array.isArray((body as { items?: unknown }).items)) throw new SpotifyError('bad-response', 'Recently played was not a list');
  const out: ParsedArtist[] = [];
  for (const item of (body as { items: unknown[] }).items) {
    const track = typeof item === 'object' && item !== null ? (item as { track?: unknown }).track : null;
    const artists = typeof track === 'object' && track !== null ? (track as { artists?: unknown }).artists : null;
    if (!Array.isArray(artists)) continue;
    for (const raw of artists) {
      const a = parseArtist(raw);
      if (a) out.push(a);
    }
  }
  return out;
}

export interface RankedList {
  origin: string;
  artists: ParsedArtist[];
}

/**
 * Merges the lists into one weight per artist. In a top list the first artist scores 1 and the last about 0, so an
 * artist in all three ranges outweighs one in a single range; each recent play adds a small amount. Artists are
 * kept apart by Spotify id, so two artists who share a name stay two entries (the matcher decides what to do with that).
 */
export function combineLists(top: RankedList[], recent: ParsedArtist[]): LibraryArtist[] {
  const byId = new Map<string, LibraryArtist>();
  const touch = (a: ParsedArtist, add: number, origin: string): void => {
    const cur = byId.get(a.id);
    if (cur) {
      cur.weight += add;
      if (!cur.origins.includes(origin)) cur.origins.push(origin);
    } else byId.set(a.id, { name: a.name, mbid: null, weight: add, origins: [origin] });
  };
  for (const list of top) {
    const n = list.artists.length;
    list.artists.forEach((a, rank) => touch(a, (n - rank) / n, list.origin));
  }
  for (const a of recent) touch(a, RECENT_PLAY_WEIGHT, 'recent');
  return [...byId.values()];
}

function retryAfterMs(res: Response): number {
  const raw = res.headers.get('Retry-After');
  const secs = raw === null ? Number.NaN : Number(raw);
  if (!Number.isFinite(secs) || secs < 0) return DEFAULT_RETRY_MS;
  return Math.min(MAX_RETRY_MS, Math.max(1000, Math.round(secs * 1000)));
}

export interface RequestOptions {
  method?: 'GET' | 'POST';
  /** Sent as JSON. */
  body?: unknown;
  signal?: AbortSignal;
}

export interface SpotifyClient {
  /** The parsed JSON of a successful answer. Throws SpotifyError for everything else. */
  json(url: string, init?: RequestOptions): Promise<unknown>;
}

/**
 * One request at a time through the shared limiter, with the token renewed and the request repeated once on a 401,
 * a 429 turned into a cool-down for everyone, and every failure reduced to a SpotifyError kind.
 */
export function createSpotifyClient(deps: SpotifyDeps): SpotifyClient {
  async function json(url: string, init: RequestOptions = {}): Promise<unknown> {
    const { signal } = init;
    for (let attempt = 0; attempt < 2; attempt++) {
      const gate = deps.limiter.tryAcquire();
      if (!gate.ok) throw new SpotifyError('rate-limited', 'Too many requests from this page', gate.retryAfterMs);
      let token: string;
      try {
        token = await deps.session.getAccessToken({ forceRefresh: attempt === 1 });
      } catch (err) {
        const kind = err instanceof Error && 'kind' in err ? String((err as { kind: unknown }).kind) : '';
        throw new SpotifyError(kind === 'network' || kind === 'rate-limited' ? 'network' : 'unauthorised', 'Could not get an access token');
      }
      const ctl = new AbortController();
      const onAbort = (): void => ctl.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? TIMEOUT_MS);
      let res: Response;
      try {
        const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
        if (init.body !== undefined) headers['Content-Type'] = 'application/json';
        res = await deps.fetch(url, {
          method: init.method ?? 'GET',
          headers,
          ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
          signal: ctl.signal,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
        });
      } catch {
        throw new SpotifyError('network', 'Spotify could not be reached');
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
      if (res.status === 429) {
        const wait = retryAfterMs(res);
        deps.limiter.penalize(wait);
        throw new SpotifyError('rate-limited', 'Spotify asked to slow down', wait);
      }
      // 401 once: the token may have been revoked or expired early, so renew it and try again. A second 401 ends the session.
      if (res.status === 401) {
        if (attempt === 0) continue;
        throw new SpotifyError('unauthorised', 'Spotify refused the session');
      }
      if (res.status === 403) throw new SpotifyError('forbidden', 'Spotify would not share this account');
      if (!res.ok) throw new SpotifyError('network', `Spotify answered ${res.status}`);
      try {
        return await res.json();
      } catch {
        throw new SpotifyError('bad-response', 'Spotify sent something that was not JSON');
      }
    }
    throw new SpotifyError('unauthorised', 'Spotify refused the session');
  }
  return { json };
}

/** Spotify as a library source: top artists in three time ranges, and the last 50 plays. Read-only, in memory only. */
export function createSpotifyProvider(deps: SpotifyDeps): LibraryProvider {
  const api = deps.apiBase ?? SPOTIFY_API;
  const apiUrl = new URL(api);
  const client = createSpotifyClient(deps);
  const getJson = (url: string, signal?: AbortSignal): Promise<unknown> => client.json(url, { signal });

  /** Only the next page of the same list is followed, never another address a response might name. */
  function isNextPage(next: string): boolean {
    try {
      const u = new URL(next);
      return u.origin === apiUrl.origin && u.pathname === `${apiUrl.pathname}/me/top/artists`;
    } catch {
      return false;
    }
  }

  async function topArtists(range: TimeRange, signal?: AbortSignal): Promise<ParsedArtist[]> {
    let url: string | null = `${api}/me/top/artists?time_range=${range}&limit=${PAGE_SIZE}`;
    const out: ParsedArtist[] = [];
    for (let page = 0; page < MAX_PAGES && url !== null; page++) {
      const parsed = parseTopArtists(await getJson(url, signal));
      out.push(...parsed.artists);
      url = parsed.next !== null && isNextPage(parsed.next) ? parsed.next : null;
    }
    return out;
  }

  return {
    id: 'spotify',
    async load(signal?: AbortSignal): Promise<LibrarySnapshot> {
      const top: RankedList[] = [];
      for (const { range, origin } of TIME_RANGES) top.push({ origin, artists: await topArtists(range, signal) });
      const recent = parseRecentlyPlayed(await getJson(`${api}/me/player/recently-played?limit=${PAGE_SIZE}`, signal));
      return { source: 'spotify', takenAt: deps.now(), artists: combineLists(top, recent) };
    },
  };
}
