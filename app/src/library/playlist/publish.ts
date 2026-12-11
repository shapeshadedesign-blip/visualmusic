import { SPOTIFY_API } from '../config';
import { cleanPlaylistName } from './name';
import { SpotifyError, type SpotifyClient, type SpotifyErrorKind } from '../providers/spotify';

export const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;
const TRACK_URI = /^spotify:track:[A-Za-z0-9]{22}$/;
/** Spotify takes up to 100 items in one add call. */
export const ADD_BATCH = 100;
export const MAX_TRACKS_PER_ALBUM = 5;
const CONCURRENCY = 3;
const DESCRIPTION = 'Made with Visual Music, a map of music genres and artists.';

export interface SpotifyApi {
  client: SpotifyClient;
  apiBase?: string;
}

/** The first `max` playable-looking track URIs of an album-tracks answer. Anything that is not clearly a Spotify track is skipped. */
export function parseAlbumTracks(body: unknown, max: number): string[] {
  if (typeof body !== 'object' || body === null) throw new SpotifyError('bad-response', 'The track list was not an object');
  const items = (body as { items?: unknown }).items;
  if (!Array.isArray(items)) throw new SpotifyError('bad-response', 'The track list had no items');
  const out: string[] = [];
  for (const item of items) {
    if (out.length >= max) break;
    if (typeof item !== 'object' || item === null) continue;
    const { uri, is_local: local } = item as { uri?: unknown; is_local?: unknown };
    if (local === true || typeof uri !== 'string' || !TRACK_URI.test(uri)) continue;
    out.push(uri);
  }
  return out;
}

export interface FoundTracks {
  /** Track URIs in plan order, each once. */
  uris: string[];
  /** Albums that gave at least one track. */
  albums: number;
  /** Albums Spotify had no usable tracks for, or could not be asked about. */
  missing: number;
}

export interface FindOptions {
  signal?: AbortSignal;
  /** Called after each album with how many are done. */
  onProgress?: (done: number, total: number) => void;
}

/** Errors that mean "stop asking": the same answer would come back for every album. */
function fatal(kind: SpotifyErrorKind): boolean {
  return kind === 'rate-limited' || kind === 'unauthorised' || kind === 'forbidden';
}

/**
 * The first `perAlbum` tracks of each album, which is the album's opening tracks and nothing cleverer: Spotify no longer
 * serves popularity for tracks, so there is nothing to rank them by. One call per album (the several-albums call has been
 * removed), a few at a time. An album that fails in an ordinary way is counted as missing; a refusal or a rate limit ends the run.
 */
export async function findTracks(api: SpotifyApi, albumIds: readonly string[], perAlbum: number, opts: FindOptions = {}): Promise<FoundTracks> {
  const base = api.apiBase ?? SPOTIFY_API;
  const per = Math.min(MAX_TRACKS_PER_ALBUM, Math.max(1, Math.floor(perAlbum)));
  const results: (string[] | null)[] = new Array<string[] | null>(albumIds.length).fill(null);
  let next = 0;
  let done = 0;
  let stop: SpotifyError | null = null;

  async function worker(): Promise<void> {
    while (stop === null && next < albumIds.length && !opts.signal?.aborted) {
      const i = next++;
      const id = albumIds[i] as string;
      if (!SPOTIFY_ID.test(id)) {
        results[i] = [];
      } else {
        try {
          const body = await api.client.json(`${base}/albums/${id}/tracks?limit=${per}`, { signal: opts.signal });
          results[i] = parseAlbumTracks(body, per);
        } catch (err) {
          if (!(err instanceof SpotifyError)) throw err;
          if (fatal(err.kind)) stop = err;
          else results[i] = [];
        }
      }
      done++;
      opts.onProgress?.(done, albumIds.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, albumIds.length) }, () => worker()));
  if (stop !== null) throw stop;
  if (opts.signal?.aborted) throw new SpotifyError('network', 'Cancelled');

  const seen = new Set<string>();
  const uris: string[] = [];
  let albums = 0;
  let missing = 0;
  for (const list of results) {
    const fresh = (list ?? []).filter((u) => !seen.has(u));
    if (fresh.length === 0) {
      missing++;
      continue;
    }
    albums++;
    for (const u of fresh) {
      seen.add(u);
      uris.push(u);
    }
  }
  // Every album failing in an ordinary way means Spotify is not answering, not that the albums are missing.
  if (albums === 0 && albumIds.length > 0 && results.every((r) => r !== null && r.length === 0)) {
    throw new SpotifyError('network', 'Spotify returned no tracks for any album');
  }
  return { uris, albums, missing };
}

export function batches<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export interface CreatedPlaylist {
  id: string;
  /** Spotify's own address for the playlist, checked to be on open.spotify.com. Null if it was missing or odd. */
  url: string | null;
}

export async function createPlaylist(api: SpotifyApi, name: string, isPublic: boolean, signal?: AbortSignal): Promise<CreatedPlaylist> {
  const base = api.apiBase ?? SPOTIFY_API;
  const body = await api.client.json(`${base}/me/playlists`, { method: 'POST', body: { name, description: DESCRIPTION, public: isPublic }, signal });
  if (typeof body !== 'object' || body === null) throw new SpotifyError('bad-response', 'The new playlist was not described');
  const { id, external_urls: urls } = body as { id?: unknown; external_urls?: unknown };
  if (typeof id !== 'string' || !SPOTIFY_ID.test(id)) throw new SpotifyError('bad-response', 'The new playlist had no usable id');
  const link = typeof urls === 'object' && urls !== null ? (urls as { spotify?: unknown }).spotify : null;
  const url = typeof link === 'string' && link.startsWith('https://open.spotify.com/') && !/[\s"'<>]/.test(link) ? link : null;
  return { id, url };
}

export type PublishOutcome =
  | { status: 'done'; url: string | null; tracks: number }
  /** The playlist exists but only some tracks went in. */
  | { status: 'partial'; url: string | null; added: number; of: number; reason: SpotifyErrorKind; retryAfterMs?: number }
  /** Spotify refused the request outright, so nothing was created. */
  | { status: 'failed'; reason: SpotifyErrorKind; retryAfterMs?: number }
  /**
   * The create call failed in a way that does not say whether the playlist exists: a timeout or dropped connection, a server
   * error, or an answer that did not check out. The request may have reached Spotify, so it must not simply be sent again.
   */
  | { status: 'uncertain' };

/** Errors that mean Spotify said no before doing anything (a rate limit, an expired session, a refusal): no playlist exists. */
function refused(kind: SpotifyErrorKind): boolean {
  return kind === 'unauthorised' || kind === 'forbidden' || kind === 'rate-limited';
}

/**
 * Creates the playlist, then adds the tracks 100 at a time. A create that fails without a clear refusal is `uncertain`
 * (see PublishOutcome). If adding stops part-way the playlist is left as it is and
 * said to be partial, with its link, rather than deleted: the visitor can finish it or remove it in Spotify.
 */
export async function publishPlaylist(api: SpotifyApi, input: { name: string; isPublic: boolean; uris: readonly string[] }, signal?: AbortSignal): Promise<PublishOutcome> {
  const name = cleanPlaylistName(input.name);
  const uris = [...new Set(input.uris)].filter((u) => TRACK_URI.test(u));
  if (name === null || uris.length === 0) return { status: 'failed', reason: 'bad-response' };
  const base = api.apiBase ?? SPOTIFY_API;
  let created: CreatedPlaylist;
  try {
    created = await createPlaylist(api, name, input.isPublic, signal);
  } catch (err) {
    if (err instanceof SpotifyError) {
      if (refused(err.kind)) return { status: 'failed', reason: err.kind, ...(err.retryAfterMs === undefined ? {} : { retryAfterMs: err.retryAfterMs }) };
      return { status: 'uncertain' };
    }
    throw err;
  }
  let added = 0;
  for (const chunk of batches(uris, ADD_BATCH)) {
    try {
      await api.client.json(`${base}/playlists/${created.id}/items`, { method: 'POST', body: { uris: chunk }, signal });
      added += chunk.length;
    } catch (err) {
      if (err instanceof SpotifyError) return { status: 'partial', url: created.url, added, of: uris.length, reason: err.kind, ...(err.retryAfterMs === undefined ? {} : { retryAfterMs: err.retryAfterMs }) };
      throw err;
    }
  }
  return { status: 'done', url: created.url, tracks: added };
}
