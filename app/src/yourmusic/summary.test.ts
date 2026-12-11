import { describe, expect, it } from 'vitest';
import type { YouSummary } from '../you/types';
import { controlsLine, matchedPercent, matchedSentence, originNote, rangeText, sourceText, summaryView } from './summary';

const summary = (over: Partial<YouSummary> = {}): YouSummary => ({
  sources: ['spotify-extended'],
  files: 3,
  filesSkipped: 0,
  plays: 1000,
  playsMatched: 820,
  playsUnmatched: 180,
  ignored: { podcasts: 0, variousArtists: 0, emptyNames: 0, tooShort: 0, duplicates: 0, unreadable: 0 },
  artistsMatched: 120,
  artistsUnmatched: 40,
  artistsUnmatchedCapped: false,
  ambiguousArtists: 0,
  ambiguousPlays: 0,
  playsViaAlias: 0,
  artistsViaAlias: 0,
  range: { firstMs: Date.UTC(2012, 2, 5), lastMs: Date.UTC(2026, 10, 30, 23) },
  topUnmatched: [],
  warnings: [],
  ...over,
});

describe('matched share', () => {
  it('rounds to a whole percentage', () => {
    expect(matchedPercent(820, 1000)).toBe(82);
    expect(matchedPercent(1, 3)).toBe(33);
  });
  it('never rounds a partial share to 0% or 100%', () => {
    expect(matchedPercent(1, 100000)).toBe(1);
    expect(matchedPercent(99999, 100000)).toBe(99);
    expect(matchedPercent(0, 10)).toBe(0);
    expect(matchedPercent(10, 10)).toBe(100);
  });
  it('is absent, not zero, when no plays were counted', () => {
    expect(matchedPercent(0, 0)).toBeNull();
    expect(matchedSentence(0, 0)).toBe('No plays were counted.');
  });
  it('words it as the share of plays for artists on the map', () => {
    expect(matchedSentence(820, 1000)).toBe('82% of your plays are for artists on the map.');
    expect(matchedSentence(0, 50)).toBe('None of your plays are for artists on the map.');
  });
});

describe('dates and sources', () => {
  it('writes the range in UTC months, UK style', () => {
    expect(rangeText({ firstMs: Date.UTC(2012, 2, 5), lastMs: Date.UTC(2026, 10, 30) })).toBe('March 2012 to November 2026');
  });
  it('does not shift a timestamp near midnight into the next month for a local time zone', () => {
    expect(rangeText({ firstMs: Date.UTC(2020, 0, 31, 23, 59), lastMs: Date.UTC(2020, 0, 31, 23, 59) })).toBe('January 2020');
  });
  it('has no range for undated data', () => {
    expect(rangeText(null)).toBeNull();
    expect(summaryView(summary({ range: null })).rows.find((r) => r.label === 'Dates')?.value).toBe('None in this data');
  });
  it('joins sources with and', () => {
    expect(sourceText(['spotify-extended'])).toBe('Spotify extended streaming history');
    expect(sourceText(['spotify-extended', 'apple-music'])).toBe('Spotify extended streaming history and Apple Music');
    expect(sourceText(['paste', 'csv', 'apple-music'])).toBe('Pasted list, CSV file and Apple Music');
    expect(sourceText([])).toBeNull();
  });
});

describe('summary view', () => {
  it('names the plays and artists on the map', () => {
    const v = summaryView(summary());
    expect(v.headline).toBe('820 plays by 120 artists on the map');
    expect(v.rows.find((r) => r.label === 'Plays on the map')?.value).toBe('820 of 1,000');
    expect(summaryView(summary({ artistsMatched: 1 })).headline).toContain('1 artist on');
  });
  it('passes the importer warnings through as given', () => {
    expect(summaryView(summary({ warnings: ['A file was not in the expected format and was skipped.'] })).warnings).toEqual(['A file was not in the expected format and was skipped.']);
  });
  it('says what was left out, and nothing when nothing was', () => {
    expect(summaryView(summary()).skipped).toBeNull();
    const v = summaryView(summary({ ignored: { podcasts: 1234, variousArtists: 0, emptyNames: 0, tooShort: 56, duplicates: 7, unreadable: 0 }, filesSkipped: 1 }));
    expect(v.skipped).toBe('Left out: 1,234 podcast or audiobook plays, 56 plays under 30 seconds, 7 repeated plays from overlapping files, 1 file that held no history.');
  });
  it('mentions shared names only when there are some', () => {
    expect(summaryView(summary()).ambiguous).toBeNull();
    expect(summaryView(summary({ ambiguousArtists: 2 })).ambiguous).toMatch(/^2 artists share their names/);
  });
  it('gives the Controls panel a short line', () => {
    expect(controlsLine(summary())).toBe('820 plays, 120 artists on the map');
  });
});

describe('where the data came from', () => {
  it('says so for a fresh import and for data loaded from this device', () => {
    expect(originNote('import', null)).toBe('Read in this browser just now.');
    expect(originNote('device', Date.UTC(2026, 11, 5, 12))).toBe('Loaded from this device. Saved on 5 December 2026.');
    expect(originNote('device', null)).toBe('Loaded from this device.');
    expect(originNote('device', 0)).toBe('Loaded from this device.');
  });
});
