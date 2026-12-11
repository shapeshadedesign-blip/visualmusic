/** Spotify's limit on a playlist name. */
export const MAX_NAME_LENGTH = 100;

/** A name Spotify will take: control characters gone, runs of space folded, trimmed, at most 100 characters. Null when nothing is left. */
export function cleanPlaylistName(raw: string): string | null {
  const text = raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (text === '') return null;
  return Array.from(text).slice(0, MAX_NAME_LENGTH).join('').trim();
}
