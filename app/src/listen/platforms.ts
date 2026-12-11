/**
 * Platforms, id validation, link and embed builders, and the order in which the app falls back
 * when the chosen platform has no id for an album. Pure: nothing here touches the DOM or the network.
 *
 * Every id passes a strict pattern before it reaches a URL; every piece of text is URL-encoded.
 */

export type PlatformId = 'tidal' | 'apple' | 'spotify' | 'youtube';

export interface Platform {
  id: PlatformId;
  /** Name shown to the visitor. */
  name: string;
  /** Host that is contacted when the player loads, shown in the click-to-load placeholder. */
  embedHost: string;
}

/** In the order the chooser shows them. */
export const PLATFORMS: readonly Platform[] = [
  { id: 'tidal', name: 'Tidal', embedHost: 'embed.tidal.com' },
  { id: 'apple', name: 'Apple Music', embedHost: 'embed.music.apple.com' },
  { id: 'spotify', name: 'Spotify', embedHost: 'open.spotify.com' },
  { id: 'youtube', name: 'YouTube Music', embedHost: 'www.youtube-nocookie.com' },
];

export function platformById(id: PlatformId): Platform {
  return PLATFORMS.find((p) => p.id === id) as Platform;
}

export function isPlatformId(value: unknown): value is PlatformId {
  return PLATFORMS.some((p) => p.id === value);
}

/** The platform ids of one album, as the data file stores them (numbers for Apple and Tidal). */
export interface PlatformIds {
  spotify: string | null;
  apple: number | null;
  tidal: number | null;
  youtube: string | null;
}

/** An album as far as links are concerned. */
export interface LinkableAlbum extends PlatformIds {
  title: string;
  /** 12 digit UPC or 13 digit EAN, or null. */
  upc: string | null;
}

const ID_PATTERN: Record<PlatformId, RegExp> = {
  apple: /^[1-9][0-9]{0,14}$/,
  tidal: /^[1-9][0-9]{0,14}$/,
  spotify: /^[A-Za-z0-9]{22}$/,
  youtube: /^OLAK5uy_[A-Za-z0-9_-]{33}$/,
};

/** The id as a string if it is well-formed for that platform, otherwise null. */
export function validId(platform: PlatformId, raw: unknown): string | null {
  const text = typeof raw === 'number' ? (Number.isSafeInteger(raw) ? String(raw) : '') : typeof raw === 'string' ? raw : '';
  return ID_PATTERN[platform].test(text) ? text : null;
}

/** The validated id of an album on one platform. */
export function idOf(album: PlatformIds, platform: PlatformId): string | null {
  return validId(platform, album[platform]);
}

export function validUpc(raw: unknown): string | null {
  return typeof raw === 'string' && /^(?:[0-9]{12}|[0-9]{13})$/.test(raw) ? raw : null;
}

export function hasAnyId(album: PlatformIds): boolean {
  return PLATFORMS.some((p) => idOf(album, p.id) !== null);
}

/** Direct link to an album page. Null when the id fails validation. */
export function deepLink(platform: PlatformId, id: unknown): string | null {
  const ok = validId(platform, id);
  if (ok === null) return null;
  switch (platform) {
    case 'spotify':
      return `https://open.spotify.com/album/${ok}`;
    case 'apple':
      return `https://music.apple.com/album/${ok}`;
    case 'tidal':
      return `https://tidal.com/album/${ok}`;
    case 'youtube':
      return `https://music.youtube.com/playlist?list=${ok}`;
  }
}

const QUERY_LIMIT = 200;
// A lone surrogate makes encodeURIComponent throw; titles come from a data file, so replace them first.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Search text for an album: artist and title, with control characters and stray surrogates removed, capped in length. */
export function searchText(artist: string | null, title: string): string {
  const joined = [artist, title].filter((s): s is string => !!s && s.trim().length > 0).join(' ');
  // eslint-disable-next-line no-control-regex
  const clean = joined.replace(LONE_SURROGATE, '�').replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  return chars.length > QUERY_LIMIT ? chars.slice(0, QUERY_LIMIT).join('').trim() : clean;
}

/** Search page of a platform for an album. The text is encoded, so '&', '#', '/' and quotes in titles cannot change the URL. */
export function searchLink(platform: PlatformId, artist: string | null, title: string): string {
  const q = encodeURIComponent(searchText(artist, title));
  switch (platform) {
    case 'spotify':
      return `https://open.spotify.com/search/${q}`;
    case 'apple':
      return `https://music.apple.com/search?term=${q}`;
    case 'tidal':
      return `https://tidal.com/search?q=${q}`;
    case 'youtube':
      return `https://music.youtube.com/search?q=${q}`;
  }
}

export interface EmbedSpec {
  url: string;
  /** Permissions Policy for the frame. Only what the provider's player needs. */
  allow: string;
  /** Sandbox tokens. Checked in a real browser: all four players render with these; without allow-same-origin the Apple Music player stays blank. Top navigation and forms are not granted. */
  sandbox: string;
  /** Frame height in CSS pixels at the dock width. */
  height: number;
}

const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';

/** Embed URL and frame attributes for an album, or null when the id fails validation. */
export function embedSpec(platform: PlatformId, id: unknown): EmbedSpec | null {
  const ok = validId(platform, id);
  if (ok === null) return null;
  switch (platform) {
    case 'spotify':
      return { url: `https://open.spotify.com/embed/album/${ok}`, allow: 'encrypted-media', sandbox: SANDBOX, height: 152 };
    case 'apple':
      return { url: `https://embed.music.apple.com/us/album/${ok}`, allow: 'encrypted-media; autoplay', sandbox: SANDBOX, height: 175 };
    case 'tidal':
      return { url: `https://embed.tidal.com/albums/${ok}`, allow: 'encrypted-media', sandbox: SANDBOX, height: 200 };
    case 'youtube':
      return { url: `https://www.youtube-nocookie.com/embed/videoseries?list=${ok}`, allow: 'encrypted-media', sandbox: SANDBOX, height: 170 };
  }
}

/** Order in which other platforms are tried when the chosen one has no id. Spotify and Tidal first: their embeds need no lookup. */
export const FALLBACK_ORDER: readonly PlatformId[] = ['spotify', 'tidal', 'youtube', 'apple'];

/**
 * What the app knows about an Apple Music lookup by barcode for one album:
 * undefined = not tried yet, null = tried and nothing found, string = the collection id.
 */
export type AppleLookup = string | null | undefined;

export type Playback =
  /** Embed this platform's player. `fallback` is true when it is not the visitor's platform. */
  | { kind: 'embed'; platform: PlatformId; id: string; fallback: boolean }
  /** The chosen platform is Apple Music, there is no id, but a barcode: look the id up on click. */
  | { kind: 'lookup'; upc: string }
  | { kind: 'none' };

/**
 * Which player "Play here" uses. Order: the chosen platform's own id; for Apple Music, an id found by barcode
 * (a lookup is requested while untried); any other platform that has an id; otherwise nothing.
 */
export function choosePlayback(album: LinkableAlbum, chosen: PlatformId, lookup: AppleLookup): Playback {
  const own = idOf(album, chosen) ?? (chosen === 'apple' ? validId('apple', lookup) : null);
  if (own !== null) return { kind: 'embed', platform: chosen, id: own, fallback: false };
  const upc = validUpc(album.upc);
  if (chosen === 'apple' && lookup === undefined && upc !== null) return { kind: 'lookup', upc };
  for (const p of FALLBACK_ORDER) {
    if (p === chosen) continue;
    const id = idOf(album, p);
    if (id !== null) return { kind: 'embed', platform: p, id, fallback: true };
  }
  return { kind: 'none' };
}

export type OpenAction =
  | { kind: 'link'; platform: PlatformId; url: string }
  /** Apple Music with a barcode but no id: look the id up on click, then link. */
  | { kind: 'lookup'; upc: string }
  | { kind: 'search'; platform: PlatformId; url: string };

/** What the "Open" button does: a deep link, a lookup first, or a search link when the platform has no id. */
export function chooseOpen(album: LinkableAlbum, chosen: PlatformId, artist: string | null, lookup: AppleLookup): OpenAction {
  const own = idOf(album, chosen) ?? (chosen === 'apple' ? validId('apple', lookup) : null);
  const direct = own === null ? null : deepLink(chosen, own);
  if (direct !== null) return { kind: 'link', platform: chosen, url: direct };
  const upc = validUpc(album.upc);
  if (chosen === 'apple' && lookup === undefined && upc !== null) return { kind: 'lookup', upc };
  return { kind: 'search', platform: chosen, url: searchLink(chosen, artist, album.title) };
}
