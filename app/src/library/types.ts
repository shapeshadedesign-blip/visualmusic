import type { PlatformId } from '../listen/platforms';

/**
 * Where a library came from: a login platform (reusing the app's own platform ids, so there is one meaning of
 * "platform") or a source that needs no login. Apple Music and export files can join later.
 */
export type LibrarySource = Extract<PlatformId, 'spotify'> | 'paste';

/** One artist as a source names it. The graph has no platform ids, so matching is by MusicBrainz id when known, else by name. */
export interface LibraryArtist {
  name: string;
  /** MusicBrainz artist id when the source knows it, else null. */
  mbid: string | null;
  /** Relative importance, above 0. Only the ratios between artists matter. */
  weight: number;
  /** Which list or lists of the source named this artist, such as "top-short" or "recent". */
  origins: string[];
}

/**
 * A normalised view of someone's library at one moment. It lives in memory only: platform terms and this
 * app's own rules forbid keeping it, so nothing here is ever written to storage.
 */
export interface LibrarySnapshot {
  source: LibrarySource;
  /** When the snapshot was taken, ms since the epoch. */
  takenAt: number;
  artists: LibraryArtist[];
}

/** Anything that can produce a snapshot. Spotify needs a login first; the paste source needs nothing. */
export interface LibraryProvider {
  readonly id: LibrarySource;
  load(signal?: AbortSignal): Promise<LibrarySnapshot>;
}

/** How much of a snapshot reached the map. The counts always add up: total = matched + genres + ambiguous + unmatched + unnamed. */
export interface Coverage {
  /** Artists in the snapshot. */
  total: number;
  /** Artists tied to exactly one artist on the map. */
  matched: number;
  /** Lines that named a genre rather than an artist (paste source only). */
  genres: number;
  /** Names that fit more than one artist on the map, skipped so nobody is credited wrongly. */
  ambiguous: number;
  /** Named artists the map does not have. */
  unmatched: number;
  /** Entries with no usable name. */
  unnamed: number;
}
