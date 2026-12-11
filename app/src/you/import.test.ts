import { describe, expect, it } from 'vitest';
import { runImport } from './pipeline';
import { ImportError, type ImportProgress } from './types';
import { file, matcherOf } from './testkit';

// All fixtures here are synthetic, built from documented fields (Spotify "Understanding your data" and the
// extended-history field list; Apple column names as described by third parties). None comes from a real export.

const matcher = matcherOf(['Radiohead', 'Björk', 'Sigur Rós', 'Earth, Wind & Fire', ['Nirvana', 3], ['Nirvana', 50], 'Run-D.M.C.']);
const NODE = { radiohead: 0, bjork: 1, sigur: 2, ewf: 3, nirvanaBig: 5, rundmc: 6 };

const ext = (o: Record<string, unknown>) =>
  JSON.stringify({
    ts: '2020-06-01T12:00:00Z',
    username: 'CANARY_USERNAME',
    platform: 'iOS',
    ms_played: 200_000,
    conn_country: 'PT',
    ip_addr_decrypted: '203.0.113.7',
    master_metadata_track_name: 'Song A',
    master_metadata_album_artist_name: 'Radiohead',
    master_metadata_album_album_name: 'Album',
    spotify_track_uri: 'spotify:track:x',
    episode_name: null,
    episode_show_name: null,
    spotify_episode_uri: null,
    ...o,
  });

const extFile = (...rows: string[]) => `[\n${rows.join(',\n')}\n]`;

async function run(inputs: Parameters<typeof runImport>[0], onProgress?: (p: ImportProgress) => void) {
  return (await runImport(inputs, matcher, { onProgress })).aggregate;
}

describe('Spotify extended streaming history', () => {
  it('counts a play at 30 seconds and not at 29.999', async () => {
    const a = await run([
      file('Streaming_History_Audio_2020_0.json', extFile(ext({ ms_played: 30_000, ts: '2020-01-01T00:00:00Z' }), ext({ ms_played: 29_999, ts: '2020-01-02T00:00:00Z' }), ext({ ms_played: 0, ts: '2020-01-03T00:00:00Z' }))),
    ]);
    expect(a.summary.playsMatched).toBe(1);
    expect(a.summary.ignored.tooShort).toBe(2);
    expect(a.artists[0]?.plays).toBe(1);
  });

  it('skips podcasts, audiobooks, rows with no artist and "Various Artists"', async () => {
    const a = await run([
      file(
        'Streaming_History_Audio_2020_0.json',
        extFile(
          ext({ ts: '2020-01-01T00:00:00Z' }),
          ext({ ts: '2020-01-02T00:00:00Z', spotify_episode_uri: 'spotify:episode:abc', master_metadata_album_artist_name: null }),
          ext({ ts: '2020-01-03T00:00:00Z', episode_show_name: 'A Show', master_metadata_album_artist_name: null }),
          ext({ ts: '2020-01-04T00:00:00Z', audiobook_uri: 'spotify:show:z' }),
          ext({ ts: '2020-01-05T00:00:00Z', master_metadata_album_artist_name: null }),
          ext({ ts: '2020-01-06T00:00:00Z', master_metadata_album_artist_name: '   ' }),
          ext({ ts: '2020-01-07T00:00:00Z', master_metadata_album_artist_name: 'Various Artists' }),
        ),
      ),
    ]);
    expect(a.summary.plays).toBe(1);
    expect(a.summary.ignored).toMatchObject({ podcasts: 3, emptyNames: 2, variousArtists: 1 });
  });

  it('drops the same play found in two overlapping files, but keeps a repeat at another time', async () => {
    const same = ext({ ts: '2020-02-02T02:02:02Z', master_metadata_track_name: 'Repeat' });
    const a = await run([
      file('Streaming_History_Audio_2019-2020_0.json', extFile(same, ext({ ts: '2020-02-03T00:00:00Z', master_metadata_track_name: 'Repeat' }))),
      file('Streaming_History_Audio_2020-2021_1.json', extFile(same, ext({ ts: '2020-02-02T02:02:02Z', master_metadata_track_name: 'Other' }))),
    ]);
    expect(a.summary.playsMatched).toBe(3);
    expect(a.summary.ignored.duplicates).toBe(1);
  });

  it('sums minutes and tracks first, last and plays per UTC year across the new-year boundary', async () => {
    const a = await run([
      file(
        'Streaming_History_Audio_2019-2021_0.json',
        extFile(
          ext({ ts: '2019-12-31T23:59:59Z', ms_played: 60_000 }),
          ext({ ts: '2020-01-01T00:00:00Z', ms_played: 120_000 }),
          ext({ ts: '2021-07-01T10:00:00Z', ms_played: 180_000 }),
          ext({ ts: '2021-07-02T10:00:00Z', ms_played: 180_000 }),
        ),
      ),
    ]);
    const r = a.artists[0];
    expect(r).toEqual({ node: NODE.radiohead, plays: 4, minutes: 9, firstMs: Date.UTC(2019, 11, 31, 23, 59, 59), lastMs: Date.UTC(2021, 6, 2, 10), years: { 2019: 1, 2020: 1, 2021: 2 } });
    expect(a.summary.range).toEqual({ firstMs: r?.firstMs, lastMs: r?.lastMs });
    expect(a.summary.sources).toEqual(['spotify-extended']);
  });

  it('matches names through the normaliser, counts ambiguity and lists unmatched names by plays', async () => {
    const row = (n: string, ts: string) => ext({ master_metadata_album_artist_name: n, ts });
    const a = await run([
      file(
        'Streaming_History_Audio_2020_0.json',
        extFile(row('BJORK', '2020-01-01T00:00:01Z'), row('sigur ros', '2020-01-01T00:00:02Z'), row('Earth, Wind and Fire', '2020-01-01T00:00:03Z'), row('Run DMC', '2020-01-01T00:00:04Z'), row('NIRVANA', '2020-01-01T00:00:05Z'), row('NIRVANA', '2020-01-01T00:00:06Z'), row('Unknown Band', '2020-01-01T00:00:07Z'), row('Unknown Band', '2020-01-01T00:00:08Z'), row('Other Band', '2020-01-01T00:00:09Z')),
      ),
    ]);
    expect(a.artists.map((x) => x.node).sort()).toEqual([NODE.bjork, NODE.sigur, NODE.ewf, NODE.nirvanaBig, NODE.rundmc].sort());
    expect(a.artists[0]).toMatchObject({ node: NODE.nirvanaBig, plays: 2 });
    expect(a.summary).toMatchObject({ playsMatched: 6, playsUnmatched: 3, plays: 9, artistsMatched: 5, artistsUnmatched: 2, ambiguousArtists: 1, ambiguousPlays: 2 });
    expect(a.summary.topUnmatched).toEqual([{ name: 'Unknown Band', plays: 2 }, { name: 'Other Band', plays: 1 }]);
  });

  it('keeps only the 20 most played unmatched names', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ext({ master_metadata_album_artist_name: `Nobody ${i}`, ts: `2020-01-01T00:00:${String(i).padStart(2, '0')}Z` }));
    const a = await run([file('Streaming_History_Audio_2020_0.json', extFile(...rows))]);
    expect(a.summary.topUnmatched).toHaveLength(20);
    expect(a.summary.artistsUnmatched).toBe(30);
  });

  it('survives a bad row and a file cut short, and says so without quoting the file', async () => {
    const a = await run([file('Streaming_History_Audio_2020_0.json', `[${ext({ ts: '2020-01-01T00:00:00Z' })},{"ts": "oops",,},${ext({ ts: '2020-01-02T00:00:00Z' })},{"ts":"2020-01`)]);
    expect(a.summary.playsMatched).toBe(2);
    expect(a.summary.ignored.unreadable).toBe(1);
    expect(a.summary.warnings).toEqual(['A history file ended early; the rows before the break were read.']);
  });

  it('reads the older endsong_N.json name', async () => {
    const a = await run([file('endsong_0.json', extFile(ext({})))]);
    expect(a.summary.playsMatched).toBe(1);
  });
});

describe('Spotify account-data history (basic)', () => {
  const basic = (o: Record<string, unknown>) => JSON.stringify({ endTime: '2021-05-14 18:22', artistName: 'Björk', trackName: 'Song', msPlayed: 200_000, ...o });

  it('reads endTime as UTC, applies the 30 second rule and de-duplicates', async () => {
    const a = await run([
      file('StreamingHistory0.json', `[${basic({})},${basic({ endTime: '2021-05-14 18:25', msPlayed: 5000 })}]`),
      file('StreamingHistory_music_1.json', `[${basic({})}]`),
    ]);
    expect(a.summary).toMatchObject({ playsMatched: 1, sources: ['spotify-basic'] });
    expect(a.summary.ignored).toMatchObject({ tooShort: 1, duplicates: 1 });
    expect(a.artists[0]).toMatchObject({ firstMs: Date.UTC(2021, 4, 14, 18, 22), years: { 2021: 1 } });
  });

  it('does not read the podcast history file, or any other JSON file', async () => {
    const podcast = file('StreamingHistory_podcast_0.json', `[{"endTime":"2021-05-14 18:22","artistName":"Radiohead","trackName":"x","msPlayed":999999}]`);
    await expect(run([podcast, file('Identity.json', '{"displayName":"CANARY"}')])).rejects.toMatchObject({ code: 'no-data' });
    const a = await run([podcast, file('StreamingHistory0.json', `[${basic({})}]`)]);
    expect(a.summary).toMatchObject({ playsMatched: 1, filesSkipped: 1 });
  });
});

describe('Apple Music CSV', () => {
  const daily =
    '﻿Track Description,Date Played,Play Count,Play Duration Milliseconds\r\n' +
    '"Sigur Rós - Hoppípolla",20200305,3,540000\r\n' +
    '"Earth, Wind & Fire - September - Single Version",20200306,2,430000\r\n' +
    'Unknown Artist - Some Song,20200307,5,100000\r\n' +
    'A track with no separator,20200308,1,1000\r\n' +
    'Radiohead - Creep,20200309,0,0\r\n';

  it('reads the daily table: artist is left of the first " - ", plays come from Play Count, dates are UTC days', async () => {
    const a = await run([file('Apple Music - Play History Daily Tracks.csv', daily)]);
    expect(a.summary).toMatchObject({ playsMatched: 5, playsUnmatched: 5, sources: ['apple-music'] });
    expect(a.summary.ignored.unreadable).toBe(2);
    expect(a.artists.find((x) => x.node === NODE.sigur)).toMatchObject({ plays: 3, minutes: 9, firstMs: Date.UTC(2020, 2, 5), years: { 2020: 3 } });
    expect(a.artists.find((x) => x.node === NODE.ewf)?.plays).toBe(2);
    expect(a.summary.topUnmatched).toEqual([{ name: 'Unknown Artist', plays: 5 }]);
  });

  it('finds columns by alias in any case and order', async () => {
    const a = await run([file('x.csv', 'PLAY COUNT,date played,track description\n4,2020-01-01,Björk - Joga\n')]);
    expect(a.artists[0]).toMatchObject({ node: NODE.bjork, plays: 4 });
  });

  const activity = (rows: string[]) => `Event Type,Event End Timestamp,Song Name,Artist Name,Play Duration Milliseconds,Device\n${rows.join('\n')}\n`;

  it('reads the play log: only play-end events count, short plays do not, and the same event is not counted twice', async () => {
    const csv = activity([
      'PLAY_END,2021-01-01T10:00:00.000Z,Song 1,Radiohead,200000,"Phone, CANARY_DEVICE"',
      'PLAY_START,2021-01-01T10:00:00.000Z,Song 1,Radiohead,0,x',
      'PLAY_END,2021-01-01T10:05:00.000Z,Song 2,Radiohead,10000,x',
      'PLAY_END,2021-01-01T10:00:00.000Z,Song 1,Radiohead,200000,x',
      'PLAY_END,2021-01-02T10:00:00.000Z,Song 3,Radiohead,,x',
    ]);
    const a = await run([file('Apple Music Play Activity.csv', csv)]);
    expect(a.summary).toMatchObject({ playsMatched: 2 });
    expect(a.summary.ignored).toMatchObject({ tooShort: 1, duplicates: 1 });
  });

  it('skips a play log with no artist column and says why', async () => {
    const csv = 'Event Type,Event End Timestamp,Song Name,Play Duration Milliseconds\nPLAY_END,2021-01-01T10:00:00Z,Song,200000\n';
    await expect(run([file('Apple Music Play Activity.csv', csv)])).rejects.toMatchObject({ code: 'no-data' });
    const a = await run([file('Apple Music Play Activity.csv', csv), file('Apple Music - Play History Daily Tracks.csv', daily)]);
    expect(a.summary.warnings.join(' ')).toContain('no artist column');
    expect(a.summary.playsMatched).toBe(5);
  });

  it('reads only the play log when both files come with an artist column', async () => {
    const a = await run([
      file('Apple Music - Play History Daily Tracks.csv', daily),
      file('Apple Music Play Activity.csv', activity(['PLAY_END,2021-01-01T10:00:00Z,Song 1,Björk,200000,x'])),
    ]);
    expect(a.summary.plays).toBe(1);
    expect(a.summary.warnings.join(' ')).toContain('Both Apple Music files');
  });
});

describe('Paste list and Last.fm style CSV', () => {
  it('counts each pasted line as one play, with no dates and no minutes', async () => {
    const a = await run([file('pasted.txt', 'Radiohead\nradiohead\nBjörk - Joga\n1. Sigur Rós\n- Run DMC\n\n   \nSomebody Else\nHot Chip – Ready for the Floor\n')]);
    expect(a.summary).toMatchObject({ playsMatched: 5, playsUnmatched: 2, range: null, sources: ['paste'] });
    expect(a.artists.find((x) => x.node === NODE.radiohead)).toEqual({ node: NODE.radiohead, plays: 2, minutes: null, firstMs: null, lastMs: null, years: {} });
    expect(a.summary.topUnmatched.map((u) => u.name).sort()).toEqual(['Hot Chip', 'Somebody Else']);
  });

  it('prefers the whole line when it is already a known artist, even with " - " in it', async () => {
    const m = matcherOf(['Godspeed - Live Band', 'Godspeed']);
    const a = (await runImport([file('p.txt', 'Godspeed - Live Band\nGodspeed - Other\n')], m)).aggregate;
    expect(a.artists.map((x) => [x.node, x.plays]).sort()).toEqual([[0, 1], [1, 1]]);
  });

  it('reads a Last.fm style CSV: artist column, uts or text timestamps, optional counts', async () => {
    const a = await run([file('scrobbles.csv', 'uts,utc_time,artist,artist_mbid,album,track\n1551694272,"4 Mar 2019, 10:11",Radiohead,,A,B\n1551694300,"4 Mar 2019, 10:12",Björk,,A,B\n')]);
    expect(a.summary).toMatchObject({ playsMatched: 2, sources: ['csv'] });
    expect(a.artists.find((x) => x.node === NODE.radiohead)).toMatchObject({ firstMs: 1551694272000, years: { 2019: 1 } });
    const b = await run([file('top.csv', 'Artist;Playcount\nRadiohead;120\nBjörk;80\n')]);
    expect(b.summary.playsMatched).toBe(200);
  });

  it('treats a text file whose first line is a header with an artist column as CSV, otherwise as a list', async () => {
    const csv = await run([file('p.txt', 'Artist,Date\nRadiohead,2020-01-01\n')]);
    expect(csv.summary.sources).toEqual(['csv']);
    const list = await run([file('p.txt', 'Radiohead, Björk, Sigur Rós\n')]);
    expect(list.summary.sources).toEqual(['paste']);
    expect(list.summary.playsMatched).toBe(0);
  });

  it('skips a .csv with no artist column instead of treating it as a list', async () => {
    await expect(run([file('x.csv', 'a,b\n1,2\n')])).rejects.toMatchObject({ code: 'no-data' });
  });
});

describe('pipeline behaviour', () => {
  it('reports progress that never goes backwards and ends complete', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ext({ ts: `2020-01-01T00:${String(i).padStart(2, '0')}:00Z` }));
    const seen: ImportProgress[] = [];
    await run([file('Streaming_History_Audio_a_0.json', extFile(...rows)), file('Streaming_History_Audio_b_1.json', extFile(...rows))], (p) => seen.push(p));
    expect(seen.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]?.bytes).toBeGreaterThanOrEqual(seen[i - 1]?.bytes ?? 0);
      expect(seen[i]?.plays).toBeGreaterThanOrEqual(seen[i - 1]?.plays ?? 0);
    }
    const last = seen[seen.length - 1];
    expect(last).toMatchObject({ files: 2, filesTotal: 2, plays: 50 });
    expect(last?.bytes).toBe(last?.bytesTotal);
  });

  it('stops with a cancelled error when the signal aborts', async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(runImport([file('Streaming_History_Audio_a_0.json', extFile(ext({})))], matcher, { signal: ctl.signal })).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('refuses a file over the size limit before reading it', async () => {
    const big = { name: 'Streaming_History_Audio_a_0.json', blob: { size: 601 * 1024 * 1024, stream: () => { throw new Error('must not be read'); } } as unknown as Blob };
    await expect(runImport([big], matcher)).rejects.toMatchObject({ code: 'too-large' });
  });

  it('fails with a clear message when nothing recognisable is given', async () => {
    const err = await run([file('photo.jpg', 'not music')]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImportError);
    expect((err as ImportError).code).toBe('no-data');
  });

  it('finishes a large synthetic history in chunks without holding it whole', async () => {
    const rows = Array.from({ length: 20_000 }, (_, i) => ext({ ts: new Date(Date.UTC(2015, 0, 1) + i * 60_000).toISOString() }));
    const a = await run([file('Streaming_History_Audio_big_0.json', extFile(...rows))]);
    expect(a.summary.playsMatched).toBe(20_000);
    expect(Object.keys(a.artists[0]?.years ?? {}).sort()).toEqual(['2015']);
  });
});
