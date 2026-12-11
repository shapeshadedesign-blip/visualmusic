import { describe, expect, it } from 'vitest';
import { runImport } from './pipeline';
import { buildZip, matcherOf, recordingBlob, text, type ZipSpec } from './testkit';
import { listZip, safeEntryName } from './zip';

// Synthetic archives, built from the documented zip layout (local header, data, central directory, end record).

const matcher = matcherOf(['Radiohead', 'Björk']);
const row = (artist: string, ts: string) => `{"ts":"${ts}","username":"CANARY_USERNAME","ms_played":200000,"ip_addr_decrypted":"203.0.113.7","master_metadata_track_name":"CANARY_TRACK","master_metadata_album_artist_name":"${artist}"}`;
const history = `[${row('Radiohead', '2020-01-01T00:00:00Z')},${row('Björk', '2020-01-02T00:00:00Z')}]`;
const HISTORY_NAME = 'Spotify Extended Streaming History/Streaming_History_Audio_2020_0.json';

async function importZip(specs: ZipSpec[], mutate?: (b: Uint8Array) => Uint8Array) {
  const built = await buildZip(specs);
  const bytes = mutate ? mutate(built.bytes) : built.bytes;
  const rec = recordingBlob(bytes);
  const result = await runImport([{ name: 'my_spotify_data.zip', blob: rec.blob }], matcher).then(
    (r) => ({ ok: r.aggregate }),
    (e: unknown) => ({ error: e as { code: string; message: string } }),
  );
  return { built, rec, result };
}

describe('zip import', () => {
  it('reads deflate and stored history entries', async () => {
    const { result } = await importZip([
      { name: HISTORY_NAME, data: history, method: 'deflate' },
      { name: 'Spotify Extended Streaming History/Streaming_History_Audio_2021_1.json', data: `[${row('Radiohead', '2021-01-01T00:00:00Z')}]`, method: 'store' },
    ]);
    expect(result).toMatchObject({ ok: { summary: { playsMatched: 3, files: 2 } } });
  });

  it('never reads the bytes of entries that are not on the whitelist', async () => {
    const { built, rec, result } = await importZip([
      { name: 'Spotify Account Data/Identity.json', data: '{"displayName":"CANARY_NAME","email":"canary@example.test"}' },
      { name: 'Spotify Account Data/Payments.json', data: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), method: 'store' },
      { name: HISTORY_NAME, data: history },
      { name: 'Spotify Account Data/Userdata.json', data: '{"username":"CANARY_USER"}' },
      { name: 'Read_Me_First.pdf', data: 'pdf', method: 'store' },
    ]);
    expect(result).toMatchObject({ ok: { summary: { playsMatched: 2, files: 1, filesSkipped: 4 } } });
    for (const forbidden of ['Spotify Account Data/Identity.json', 'Spotify Account Data/Payments.json', 'Spotify Account Data/Userdata.json', 'Read_Me_First.pdf']) {
      const { start, end } = built.ranges[forbidden] as { start: number; end: number };
      const touched = rec.reads.some(([a, b]) => a < end && b > start);
      expect(touched, `${forbidden} was read`).toBe(false);
    }
    expect(rec.reads.some(([a, b]) => a < (built.ranges[HISTORY_NAME]?.end ?? 0) && b > (built.ranges[HISTORY_NAME]?.start ?? 0))).toBe(true);
  });

  it('reads Apple history entries and the older account-data names inside a zip', async () => {
    const { result } = await importZip([
      { name: 'Apple Music Activity/Apple Music - Play History Daily Tracks.csv', data: 'Track Description,Date Played,Play Count,Play Duration Milliseconds\nRadiohead - Creep,20200101,2,100000\n' },
      { name: 'Apple Music Activity/Apple Music - Container Details.csv', data: 'Container,Other\nx,y\n' },
    ]);
    expect(result).toMatchObject({ ok: { summary: { playsMatched: 2, sources: ['apple-music'], filesSkipped: 1 } } });
  });

  it('refuses a path that climbs out of the archive and never opens it', async () => {
    const { built, rec, result } = await importZip([
      { name: '../Streaming_History_Audio_2020_9.json', data: history },
      { name: '/etc/Streaming_History_Audio_2020_8.json', data: history },
      { name: 'C:\\x\\Streaming_History_Audio_2020_7.json', data: history },
      { name: 'a/../../Streaming_History_Audio_2020_6.json', data: history },
      { name: HISTORY_NAME, data: history },
    ]);
    expect(result).toMatchObject({ ok: { summary: { playsMatched: 2, filesSkipped: 4 } } });
    expect((result as { ok: { summary: { warnings: string[] } } }).ok.summary.warnings.join(' ')).toContain('refused');
    for (const bad of ['../Streaming_History_Audio_2020_9.json', '/etc/Streaming_History_Audio_2020_8.json']) {
      const { start, end } = built.ranges[bad] as { start: number; end: number };
      expect(rec.reads.some(([a, b]) => a < end && b > start)).toBe(false);
    }
  });

  it('recognises unsafe names', () => {
    expect(safeEntryName('a/b/c.json')).toBe('a/b/c.json');
    expect(safeEntryName('a\\b.json')).toBe('a/b.json');
    for (const bad of ['', '../x', 'a/../x', '/x', '\\x', 'C:/x', 'c:x', 'a\0b']) expect(safeEntryName(bad), bad).toBeNull();
    expect(safeEntryName('a..b/c')).toBe('a..b/c');
  });

  it('refuses an encrypted entry without reading it', async () => {
    const { built, rec, result } = await importZip([
      { name: 'Streaming_History_Audio_2020_5.json', data: 'ciphertext', flags: 1, method: 'store' },
      { name: HISTORY_NAME, data: history },
    ]);
    expect(result).toMatchObject({ ok: { summary: { playsMatched: 2, filesSkipped: 1 } } });
    const { start, end } = built.ranges['Streaming_History_Audio_2020_5.json'] as { start: number; end: number };
    expect(rec.reads.some(([a, b]) => a < end && b > start)).toBe(false);
  });

  it('refuses an archive inside an archive and says to unzip it first', async () => {
    const inner = await buildZip([{ name: HISTORY_NAME, data: history }]);
    const { result } = await importZip([{ name: 'Apple Music Activity.zip', data: inner.bytes, method: 'store' }]);
    expect(result).toMatchObject({ error: { code: 'no-data' } });
    expect((result as { error: { message: string } }).error.message).toContain('another archive');
  });

  it('stops a zip bomb whose header lies about the size', async () => {
    const zeros = new Uint8Array(8 * 1024 * 1024);
    const { result } = await importZip([{ name: HISTORY_NAME, data: zeros, declaredSize: 1000 }]);
    expect(result).toMatchObject({ error: { code: 'bad-archive' } });
  });

  it('refuses, before reading, an entry that claims to expand beyond the ratio or the size limit', async () => {
    const ratio = await importZip([{ name: HISTORY_NAME, data: 'tiny', method: 'store', declaredSize: 200 * 1024 * 1024, declaredCompressedSize: 1000 }]);
    expect(ratio.result).toMatchObject({ error: { code: 'bad-archive' } });
    const size = await importZip([{ name: HISTORY_NAME, data: 'tiny', method: 'store', declaredSize: 400 * 1024 * 1024, declaredCompressedSize: 400 * 1024 * 1024 }]);
    expect(size.result).toMatchObject({ error: { code: 'too-large' } });
    expect(ratio.rec.reads.some(([a, b]) => b - a > 1000 && a > 0 && b < ratio.built.directoryOffset && a >= 30)).toBe(false);
  });

  it('rejects a total that adds up past the limit', async () => {
    const entry = (n: number): ZipSpec => ({ name: `Streaming_History_Audio_2020_${n}.json`, data: 'x', method: 'store', declaredSize: 290 * 1024 * 1024, declaredCompressedSize: 290 * 1024 * 1024 });
    const { result } = await importZip([entry(0), entry(1), entry(2)]);
    expect(result).toMatchObject({ error: { code: 'too-large' } });
  });

  it('reports a stored entry whose sizes disagree, and an entry shorter than declared', async () => {
    const stored = await importZip([{ name: HISTORY_NAME, data: history, method: 'store', declaredSize: history.length + 10 }]);
    expect(stored.result).toMatchObject({ error: { code: 'bad-archive' } });
    const short = await importZip([{ name: HISTORY_NAME, data: history, declaredSize: history.length + 500 }]);
    expect(short.result).toMatchObject({ error: { code: 'bad-archive' } });
  });

  it('reports a truncated archive instead of reading part of it', async () => {
    const full = await buildZip([{ name: HISTORY_NAME, data: history }]);
    const cutEnd = await importZip([{ name: HISTORY_NAME, data: history }], (b) => b.slice(0, b.length - 10));
    expect(cutEnd.result).toMatchObject({ error: { code: 'bad-archive' } });
    const cutMiddle = await importZip([{ name: HISTORY_NAME, data: history }], (b) => {
      // Keep the end record but remove bytes from the data: the directory then points past the file.
      const out = new Uint8Array(b.length - 40);
      out.set(b.subarray(0, 60), 0);
      out.set(b.subarray(100), 60);
      return out;
    });
    expect(cutMiddle.result).toMatchObject({ error: { code: 'bad-archive' } });
    expect(full.bytes.length).toBeGreaterThan(100);
  });

  it('refuses a file that only starts like a zip, and ZIP64', async () => {
    await expect(listZip(new Blob([new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0])]))).rejects.toMatchObject({ reason: 'not-zip' });
    const built = await buildZip([{ name: HISTORY_NAME, data: history }]);
    const z = new Uint8Array(built.bytes);
    new DataView(z.buffer).setUint32(z.length - 6, 0xffffffff, true);
    await expect(listZip(new Blob([z as Uint8Array<ArrayBuffer>]))).rejects.toMatchObject({ reason: 'unsupported' });
    await expect(listZip(new Blob([text('PK\x03\x04 plus junk that is long enough to look like data')]))).rejects.toMatchObject({ reason: 'truncated' });
  });
});
