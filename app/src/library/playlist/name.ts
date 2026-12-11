/** Spotify's limit on a playlist name. */
export const MAX_NAME_LENGTH = 100;

/** Zero-width and bidirectional control characters (U+200B to U+200F, U+202A to U+202E, U+2066 to U+2069): invisible, so they could hide text or reorder it. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;

/** A name Spotify will take: control and invisible characters gone, runs of space folded, trimmed, at most 100 characters. Null when nothing is left. */
export function cleanPlaylistName(raw: string): string | null {
  const text = raw.replace(INVISIBLE, '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (text === '') return null;
  return Array.from(text).slice(0, MAX_NAME_LENGTH).join('').trim();
}
