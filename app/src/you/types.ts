/** Shapes shared by the import pipeline, the worker, storage and the genre aggregation. */

export type SourceType = 'spotify-extended' | 'spotify-basic' | 'apple-music' | 'csv' | 'paste';

/** What is kept for one matched artist node. Never track names, never individual play times. */
export interface YouArtist {
  /** Bundle node index. Only valid for the bundle named by YouAggregate.bundleKey. */
  node: number;
  plays: number;
  /** Total listening minutes of the plays that carried a duration, or null when none did (a pasted list has none). */
  minutes: number | null;
  /** First and last play, UTC milliseconds; null when no play carried a usable date. */
  firstMs: number | null;
  lastMs: number | null;
  /** Plays per UTC calendar year, sparse: only years with plays. */
  years: Record<number, number>;
}

export interface UnmatchedArtist {
  name: string;
  plays: number;
}

export interface IgnoredPlays {
  /** Episodes and audiobooks. */
  podcasts: number;
  variousArtists: number;
  emptyNames: number;
  /** Spotify rows shorter than 30 seconds (not counted as plays). */
  tooShort: number;
  /** The same play found again in an overlapping file. */
  duplicates: number;
  /** Rows that could not be read at all. */
  unreadable: number;
}

export interface YouSummary {
  sources: SourceType[];
  /** History files (or archive entries) that were read. */
  files: number;
  /** Files or archive entries that were not read: not a history file, refused, or unusable. */
  filesSkipped: number;
  /** Counted plays: playsMatched + playsUnmatched. */
  plays: number;
  playsMatched: number;
  playsUnmatched: number;
  ignored: IgnoredPlays;
  /** Distinct bundle artists matched. */
  artistsMatched: number;
  /** Distinct unmatched names (after normalising). A lower bound when artistsUnmatchedCapped is true. */
  artistsUnmatched: number;
  artistsUnmatchedCapped: boolean;
  /** Matched artists reached through a name that several bundle artists share; the most connected one was taken. */
  ambiguousArtists: number;
  ambiguousPlays: number;
  /** Plays matched through an alternative name (another spelling, a former name) and not the name on the map. */
  playsViaAlias: number;
  artistsViaAlias: number;
  /** First and last dated play, UTC milliseconds, or null when nothing was dated. */
  range: { firstMs: number; lastMs: number } | null;
  /** The 20 unmatched names with most plays. Memory only: storage drops it. */
  topUnmatched: UnmatchedArtist[];
  /** Fixed phrases only; they never quote the file. */
  warnings: string[];
}

export interface YouAggregate {
  format: 'music-visual-you';
  version: 1;
  /** Fingerprint of the data bundle the node indices belong to. */
  bundleKey: string;
  /** Matched artists, most plays first. */
  artists: YouArtist[];
  summary: YouSummary;
}

export interface ImportProgress {
  bytes: number;
  bytesTotal: number;
  files: number;
  filesTotal: number;
  /** Plays counted so far (matched or not). */
  plays: number;
}

export interface ImportStats {
  elapsedMs: number;
  bytesRead: number;
  /** Largest JS heap size seen while importing, where the browser reports it (Chrome); otherwise null. */
  peakHeapBytes: number | null;
}

export type ImportErrorCode = 'too-large' | 'bad-archive' | 'unsupported' | 'no-data' | 'cancelled' | 'failed';

/** A failure with a message that is safe to show: fixed text, never a quote from the file. */
export class ImportError extends Error {
  constructor(
    readonly code: ImportErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ImportError';
  }
}

/** An input to the pipeline: a File, or pasted text wrapped in a Blob. */
export interface ImportInput {
  name: string;
  blob: Blob;
}
