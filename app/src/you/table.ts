import { findColumns } from './csv';
import { MIN_PLAY_MS } from './limits';
import { parseTimestamp } from './time';
import type { PlaySink } from './tally';
import type { SourceType } from './types';

/**
 * Column names, matched ignoring case, spaces and punctuation, first alias first.
 *
 * Apple names come from third-party descriptions of the privacy export, not from Apple and not from a real file:
 * "Apple Music - Play History Daily Tracks.csv" has Track Description ("Artist - Song"), Date Played, Play Count and
 * Play Duration Milliseconds; "Apple Music Play Activity.csv" has Event Type, Event End Timestamp, Song Name and
 * Play Duration Milliseconds. Whether the activity file has an artist column is unverified ("Artist Name" is
 * what one project reports); "Container Artist Name" is deliberately not used, since it may be a playlist's author.
 */
const APPLE_DAILY = { description: ['Track Description'], date: ['Date Played'], count: ['Play Count'], duration: ['Play Duration Milliseconds'] };
const APPLE_ACTIVITY = {
  artist: ['Artist Name', 'Artist'],
  song: ['Song Name', 'Track Name'],
  eventType: ['Event Type'],
  end: ['Event End Timestamp', 'Event Start Timestamp'],
  duration: ['Play Duration Milliseconds'],
};
const GENERIC = {
  artist: ['Artist', 'Artist Name', 'Artistname', 'Artist_Name', 'Band', 'Performer', 'Creator'],
  time: ['uts', 'utc_time', 'Timestamp', 'Date', 'Time', 'Played At', 'Listened At', 'End Time', 'ts'],
  count: ['Playcount', 'Play Count', 'Plays', 'Scrobbles', 'Count'],
};

export type TableSpec =
  | { kind: 'apple-daily'; source: SourceType; description: number; date: number; count: number; duration: number }
  | { kind: 'apple-activity'; source: SourceType; artist: number; song: number; eventType: number; end: number; duration: number }
  | { kind: 'generic'; source: SourceType; artist: number; time: number; count: number };

export type TableSniff = { ok: true; spec: TableSpec } | { ok: false; reason: 'no-artist' | 'unknown' };

/** Works out what a CSV is from its header row. */
export function sniffTable(header: readonly string[]): TableSniff {
  const daily = findColumns(header, APPLE_DAILY);
  if (daily.description >= 0) return { ok: true, spec: { kind: 'apple-daily', source: 'apple-music', ...daily } };
  const act = findColumns(header, APPLE_ACTIVITY);
  if (act.eventType >= 0 && act.song >= 0) {
    return act.artist >= 0 ? { ok: true, spec: { kind: 'apple-activity', source: 'apple-music', ...act } } : { ok: false, reason: 'no-artist' };
  }
  const g = findColumns(header, GENERIC);
  if (g.artist >= 0) return { ok: true, spec: { kind: 'generic', source: 'csv', ...g } };
  return { ok: false, reason: 'unknown' };
}

function cell(row: readonly string[], i: number): string {
  return i >= 0 ? (row[i] ?? '').trim() : '';
}

function wholeNumber(s: string): number | null {
  if (!/^\d{1,9}$/.test(s)) return null;
  return Number(s);
}

/** Splits "Artist - Song" at the first " - " and keeps the left part; null when there is no separator. */
export function artistOfCombined(s: string): string | null {
  const at = s.indexOf(' - ');
  if (at < 0) return null;
  const left = s.slice(0, at).trim();
  return left === '' ? null : left;
}

export function readTableRow(spec: TableSpec, row: readonly string[], sink: PlaySink): void {
  if (spec.kind === 'apple-daily') {
    const artist = artistOfCombined(cell(row, spec.description));
    if (artist === null) return sink.ignore('unreadable');
    const count = spec.count >= 0 ? wholeNumber(cell(row, spec.count)) : 1;
    if (count === null || count < 1) return sink.ignore('unreadable');
    const dur = wholeNumber(cell(row, spec.duration));
    sink.play({ artist, t: parseTimestamp(cell(row, spec.date)), ms: dur, count });
    return;
  }
  if (spec.kind === 'apple-activity') {
    // Only rows that end a play; every other event type (starts, lyrics, ...) is not a play.
    const type = cell(row, spec.eventType).toUpperCase();
    if (type !== '' && !type.includes('END')) return;
    const artist = cell(row, spec.artist);
    if (artist === '') return sink.ignore('emptyNames');
    const raw = cell(row, spec.duration);
    const ms = wholeNumber(raw);
    if (ms !== null && ms < MIN_PLAY_MS) return sink.ignore('tooShort');
    const end = cell(row, spec.end);
    if (end !== '' && sink.duplicate(`${end}\u0001${artist}\u0001${cell(row, spec.song)}`)) return;
    sink.play({ artist, t: parseTimestamp(end), ms });
    return;
  }
  const artist = cell(row, spec.artist);
  if (artist === '') return sink.ignore('emptyNames');
  const count = spec.count >= 0 ? wholeNumber(cell(row, spec.count)) : 1;
  if (count === null || count < 1) return sink.ignore('unreadable');
  sink.play({ artist, t: parseTimestamp(cell(row, spec.time)), ms: null, count });
}

/**
 * One line of a pasted list. "Artist - something" gives the artist on the left of the first " - ", unless the
 * whole line is already a known artist. A leading list marker ("1.", "2)", "-", "*") is dropped.
 */
export function readListLine(line: string, sink: PlaySink): void {
  const text = line.replace(/^\s*(?:\d{1,3}[.)]|[-*•])\s+/, '').trim();
  if (text === '') return;
  if (!sink.knows(text)) {
    const left = artistOfCombined(text.replace(/ [–—] /g, ' - '));
    if (left !== null) return sink.play({ artist: left, t: null, ms: null });
  }
  sink.play({ artist: text, t: null, ms: null });
}
