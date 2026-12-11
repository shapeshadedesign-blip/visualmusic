import { MIN_PLAY_MS } from './limits';
import { parseTimestamp } from './time';
import type { PlaySink } from './tally';

/**
 * Entry and file names of the history files, matched on the last path segment.
 * Extended history: `Streaming_History_Audio_2019-2021_0.json` (and the older `endsong_0.json`).
 * Account data: `StreamingHistory0.json` or `StreamingHistory_music_0.json`; the podcast and video files are not matched.
 */
export const SPOTIFY_EXTENDED_NAME = /^(?:streaming_history_audio_.*|endsong_\d+)\.json$/i;
export const SPOTIFY_BASIC_NAME = /^streaminghistory(?:_music)?_?\d+\.json$/i;

function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/**
 * One row of the extended streaming history. Reads only ts, ms_played, the album-artist and track names (the
 * track only to tell two plays apart; it is hashed, never kept) and the episode and audiobook markers.
 * The username, IP address, device and country fields in the row are never looked at.
 */
export function readExtendedRow(row: unknown, sink: PlaySink): void {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) return sink.ignore('unreadable');
  const r = row as Record<string, unknown>;
  if (text(r.spotify_episode_uri) !== '' || text(r.episode_name) !== '' || text(r.episode_show_name) !== '' || text(r.audiobook_uri) !== '') return sink.ignore('podcasts');
  const artist = text(r.master_metadata_album_artist_name).trim();
  if (artist === '') return sink.ignore('emptyNames');
  const ms = typeof r.ms_played === 'number' && Number.isFinite(r.ms_played) ? r.ms_played : null;
  if (ms === null) return sink.ignore('unreadable');
  if (ms < MIN_PLAY_MS) return sink.ignore('tooShort');
  const ts = text(r.ts);
  if (sink.duplicate(`${ts}\u0001${artist}\u0001${text(r.master_metadata_track_name)}`)) return;
  sink.play({ artist, t: parseTimestamp(ts), ms });
}

/** One row of the basic account-data history: endTime (UTC, to the minute), artistName, trackName, msPlayed. */
export function readBasicRow(row: unknown, sink: PlaySink): void {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) return sink.ignore('unreadable');
  const r = row as Record<string, unknown>;
  const artist = text(r.artistName).trim();
  if (artist === '') return sink.ignore('emptyNames');
  const ms = typeof r.msPlayed === 'number' && Number.isFinite(r.msPlayed) ? r.msPlayed : null;
  if (ms === null) return sink.ignore('unreadable');
  if (ms < MIN_PLAY_MS) return sink.ignore('tooShort');
  const end = text(r.endTime);
  if (sink.duplicate(`${end}\u0001${artist}\u0001${text(r.trackName)}`)) return;
  sink.play({ artist, t: parseTimestamp(end), ms });
}
