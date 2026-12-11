/** Where Spotify's endpoints are, and what this build is allowed to ask for. */
export const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
export const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
export const SPOTIFY_API = 'https://api.spotify.com/v1';
/** What every login asks for: read-only, top artists and recently played. Playlist permission is a separate, later step (see playlistScopes). */
export const SPOTIFY_SCOPES = ['user-top-read', 'user-read-recently-played'] as const;

export type Visibility = 'private' | 'public';

/**
 * Playlist permission is asked for only when the visitor chooses to create a playlist, never at the first login, and
 * only for the kind they chose: a private playlist needs `playlist-modify-private`, a public one `playlist-modify-public`.
 * `need` is what must have been granted; `ask` is what the login requests (a public request keeps the private scope too,
 * since a fresh consent replaces the earlier one).
 */
export function playlistScopes(v: Visibility): { need: readonly string[]; ask: readonly string[] } {
  return v === 'public'
    ? { need: ['playlist-modify-public'], ask: ['playlist-modify-private', 'playlist-modify-public'] }
    : { need: ['playlist-modify-private'], ask: ['playlist-modify-private'] };
}

export interface SpotifyConfig {
  clientId: string;
  redirectUri: string;
  scopes: readonly string[];
}

export type ConfigProblem =
  /** No client id was set at build time (VITE_SPOTIFY_CLIENT_ID). */
  | { reason: 'no-client-id' }
  /** The redirect would leave this origin, so sessionStorage would not survive the round trip. `open` is where to go instead. */
  | { reason: 'wrong-origin'; open: string }
  /** Spotify accepts https, or http on a loopback address only. */
  | { reason: 'insecure-redirect' };

export type ConfigResult = { ok: true; config: SpotifyConfig } | ({ ok: false } & ConfigProblem);

export interface EnvLike {
  VITE_SPOTIFY_CLIENT_ID?: string;
  VITE_SPOTIFY_REDIRECT_URI?: string;
}

export interface PageLocation {
  origin: string;
  protocol: string;
  hostname: string;
  port: string;
}

/** A Spotify client id is public (PKCE has no secret) and 32 hexadecimal characters; this accepts any short alphanumeric id. */
const CLIENT_ID = /^[A-Za-z0-9]{16,64}$/;

function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === '[::1]';
}

/**
 * Works out the login settings from build-time variables and where the page is. The redirect defaults to this page's
 * own address; on `localhost` it becomes `127.0.0.1`, because Spotify rejects `localhost`. The page must then also be
 * open at that address: the verifier waits in sessionStorage, which belongs to one origin.
 */
export function resolveSpotifyConfig(env: EnvLike, loc: PageLocation, baseUrl: string): ConfigResult {
  const clientId = (env.VITE_SPOTIFY_CLIENT_ID ?? '').trim();
  if (!CLIENT_ID.test(clientId)) return { ok: false, reason: 'no-client-id' };
  const base = baseUrl.startsWith('/') ? baseUrl : '/';
  const fallbackOrigin = loc.hostname === 'localhost' ? `${loc.protocol}//127.0.0.1${loc.port ? `:${loc.port}` : ''}` : loc.origin;
  const raw = (env.VITE_SPOTIFY_REDIRECT_URI ?? '').trim() || `${fallbackOrigin}${base}`;
  let redirect: URL;
  try {
    redirect = new URL(raw);
  } catch {
    return { ok: false, reason: 'insecure-redirect' };
  }
  const secure = redirect.protocol === 'https:' || (redirect.protocol === 'http:' && isLoopback(redirect.hostname));
  if (!secure || redirect.username !== '' || redirect.password !== '' || redirect.hash !== '') return { ok: false, reason: 'insecure-redirect' };
  if (redirect.origin !== loc.origin) return { ok: false, reason: 'wrong-origin', open: redirect.href };
  return { ok: true, config: { clientId, redirectUri: redirect.href, scopes: SPOTIFY_SCOPES } };
}
