import type { SourceType, YouSummary } from '../you/types';

/** Plain text for the done state of the panel, worked out from the importer's summary. Pure. */

const n = (v: number): string => v.toLocaleString('en-GB');

const SOURCE_NAMES: Record<SourceType, string> = {
  'spotify-extended': 'Spotify extended streaming history',
  'spotify-basic': 'Spotify account data',
  'apple-music': 'Apple Music',
  csv: 'CSV file',
  paste: 'Pasted list',
};

/** "Spotify extended streaming history and Apple Music"; null when the importer named no source. */
export function sourceText(sources: readonly SourceType[]): string | null {
  const names = sources.map((s) => SOURCE_NAMES[s]);
  if (names.length === 0) return null;
  if (names.length === 1) return names[0] as string;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] as string}`;
}

/**
 * Share of counted plays that are for artists on the map, as a whole percentage. Never rounds a partial share to
 * 0% or to 100%: those words are kept for none and all.
 */
export function matchedPercent(playsMatched: number, plays: number): number | null {
  if (!(plays > 0)) return null;
  const share = playsMatched / plays;
  if (share <= 0) return 0;
  if (share >= 1) return 100;
  return Math.min(99, Math.max(1, Math.round(share * 100)));
}

export function matchedSentence(playsMatched: number, plays: number): string {
  const p = matchedPercent(playsMatched, plays);
  if (p === null) return 'No plays were counted.';
  if (p === 0) return 'None of your plays are for artists on the map.';
  return `${p}% of your plays are for artists on the map.`;
}

const monthYear = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** "March 2012 to November 2026", or one month; null when the data carried no dates (a pasted list). */
export function rangeText(range: YouSummary['range']): string | null {
  if (!range) return null;
  const a = monthYear.format(range.firstMs);
  const b = monthYear.format(range.lastMs);
  return a === b ? a : `${a} to ${b}`;
}

export interface SummaryRow {
  label: string;
  value: string;
}

export interface SummaryView {
  headline: string;
  matched: string;
  rows: SummaryRow[];
  warnings: string[];
  /** One line on what was left out of the counts, or null when nothing was. */
  skipped: string | null;
  ambiguous: string | null;
  /** One line on plays matched through alternative names, or null when there were none. */
  viaAlias: string | null;
}

function skippedText(s: YouSummary): string | null {
  const i = s.ignored;
  const parts: string[] = [];
  if (i.podcasts) parts.push(`${n(i.podcasts)} podcast or audiobook plays`);
  if (i.tooShort) parts.push(`${n(i.tooShort)} plays under 30 seconds`);
  if (i.duplicates) parts.push(`${n(i.duplicates)} repeated plays from overlapping files`);
  if (i.variousArtists) parts.push(`${n(i.variousArtists)} plays credited to “Various Artists”`);
  if (i.emptyNames) parts.push(`${n(i.emptyNames)} plays with no artist name`);
  if (i.unreadable) parts.push(`${n(i.unreadable)} rows that could not be read`);
  if (s.filesSkipped) parts.push(`${n(s.filesSkipped)} ${s.filesSkipped === 1 ? 'file' : 'files'} that held no history`);
  return parts.length ? `Left out: ${parts.join(', ')}.` : null;
}

/** "1,204 plays matched through alternative names, such as another spelling or a former name." */
export function aliasText(s: YouSummary): string | null {
  const plays = s.playsViaAlias ?? 0;
  return plays > 0 ? `${n(plays)} ${plays === 1 ? 'play' : 'plays'} matched through alternative names, such as another spelling or a former name.` : null;
}

export function summaryView(s: YouSummary): SummaryView {
  const rows: SummaryRow[] = [
    { label: 'Plays on the map', value: `${n(s.playsMatched)} of ${n(s.plays)}` },
    { label: 'Artists on the map', value: n(s.artistsMatched) },
  ];
  const range = rangeText(s.range);
  rows.push({ label: 'Dates', value: range ?? 'None in this data' });
  const source = sourceText(s.sources);
  if (source) rows.push({ label: 'Source', value: source });
  return {
    headline: `${n(s.playsMatched)} plays by ${n(s.artistsMatched)} ${s.artistsMatched === 1 ? 'artist' : 'artists'} on the map`,
    matched: matchedSentence(s.playsMatched, s.plays),
    rows,
    warnings: [...s.warnings],
    skipped: skippedText(s),
    viaAlias: aliasText(s),
    ambiguous: s.ambiguousArtists > 0 ? `${n(s.ambiguousArtists)} ${s.ambiguousArtists === 1 ? 'artist shares its name' : 'artists share their names'} with others on the map, so the best-connected one was taken.` : null,
  };
}

/** The short readout in the Controls panel, for example "12,345 plays, 1,203 artists on the map". */
export function controlsLine(s: YouSummary): string {
  return `${n(s.playsMatched)} plays, ${n(s.artistsMatched)} ${s.artistsMatched === 1 ? 'artist' : 'artists'} on the map`;
}

const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

/** Where the data on the map came from: read just now, or loaded from this device (with the day it was saved, when known). */
export function originNote(origin: 'import' | 'device', savedAtMs: number | null): string {
  if (origin === 'import') return 'Read in this browser just now.';
  return savedAtMs && savedAtMs > 0 ? `Loaded from this device. Saved on ${dayMonthYear.format(savedAtMs)}.` : 'Loaded from this device.';
}
