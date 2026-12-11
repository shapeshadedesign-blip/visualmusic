/** Hard limits for what the importer will read. A real extended-history export is about 155 MB in about 20 files. */
export const LIMITS = {
  maxFiles: 200,
  /** One input file, or one archive entry once decompressed. */
  maxFileBytes: 300 * 1024 * 1024,
  /** Everything read in one import, after decompression. */
  maxTotalBytes: 600 * 1024 * 1024,
  maxZipEntries: 10_000,
  maxZipDirectoryBytes: 4 * 1024 * 1024,
  /** An entry larger than 1 MB that claims to expand by more than this is refused unread. */
  maxExpansionRatio: 1000,
  /** One JSON row of a history file. */
  maxJsonRowChars: 100_000,
  maxCsvFieldChars: 100_000,
  maxLineChars: 1000,
  maxPasteChars: 5_000_000,
  /** Distinct unmatched names kept in memory; further new names still count as plays. */
  maxUnmatchedNames: 100_000,
  topUnmatched: 20,
  maxNameChars: 120,
} as const;

/** Spotify's own rule for a stream. */
export const MIN_PLAY_MS = 30_000;
