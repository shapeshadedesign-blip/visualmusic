import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runImport } from './pipeline';
import { createYouStorage } from './storage';
import { buildZip, fakeIndexedDB, file, matcherOf } from './testkit';
import type { YouAggregate } from './types';

// Canary strings are planted in every field the importer must not keep. Synthetic, built from documented fields.
const CANARIES = ['CANARY_USERNAME', 'CANARY_TRACK', '203.0.113.7', '2001:db8::7', 'CANARY_DEVICE', 'CANARY_ALBUM', 'spotify:track:CANARYURI', 'CANARY_PODCAST', 'CANARY_COUNTRY', 'CANARY_AGENT'];
const matcher = matcherOf(['Radiohead', 'Björk']);

const row = (artist: string | null, ts: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    ts,
    username: 'CANARY_USERNAME',
    platform: 'CANARY_DEVICE',
    ms_played: 200_000,
    conn_country: 'CANARY_COUNTRY',
    ip_addr_decrypted: '203.0.113.7',
    ip_addr: '2001:db8::7',
    user_agent_decrypted: 'CANARY_AGENT',
    master_metadata_track_name: 'CANARY_TRACK',
    master_metadata_album_artist_name: artist,
    master_metadata_album_album_name: 'CANARY_ALBUM',
    spotify_track_uri: 'spotify:track:CANARYURI',
    episode_name: null,
    episode_show_name: null,
    spotify_episode_uri: null,
    ...extra,
  });

const history = `[${row('Radiohead', '2020-05-05T05:05:05Z')},${row('Björk', '2021-05-05T05:05:05Z')},${row('Stranger Band', '2021-06-05T05:05:05Z')},${row(null, '2021-07-05T05:05:05Z', { episode_show_name: 'CANARY_PODCAST', spotify_episode_uri: 'spotify:episode:x' })},{"ts": "2021-08-08T08:08:08Z", "username": "CANARY_USERNAME", "ip_addr": "2001:db8::7", ,},${row('Radiohead', '2020-05-05T05:05:05Z')}]`;

const spy = (): Array<ReturnType<typeof vi.spyOn>> => (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));

let storageCalls: string[];
beforeEach(() => {
  storageCalls = [];
  const trap = new Proxy({}, { get: (_t, prop) => (storageCalls.push(`get ${String(prop)}`), undefined), set: (_t, prop) => (storageCalls.push(`set ${String(prop)}`), true) });
  vi.stubGlobal('localStorage', trap);
  vi.stubGlobal('sessionStorage', trap);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function leaks(value: unknown): string[] {
  const s = JSON.stringify(value);
  return CANARIES.filter((c) => s.includes(c));
}

describe('what an import keeps', () => {
  it('contains no track, username, IP, device, country or podcast text, from a plain file', async () => {
    const consoleSpies = spy();
    const { aggregate } = await runImport([file('Streaming_History_Audio_2020_0.json', history)], matcher);
    expect(aggregate.summary.playsMatched).toBe(2);
    expect(leaks(aggregate)).toEqual([]);
    expect(Object.keys(aggregate.artists[0] ?? {}).sort()).toEqual(['firstMs', 'lastMs', 'minutes', 'node', 'plays', 'years']);
    expect(consoleSpies.every((s) => s.mock.calls.length === 0)).toBe(true);
    expect(storageCalls).toEqual([]);
  });

  it('contains none of it from a zip that also holds identity and payment files', async () => {
    const zip = await buildZip([
      { name: 'Spotify Account Data/Identity.json', data: '{"displayName":"CANARY_USERNAME","email":"CANARY_DEVICE"}' },
      { name: 'Spotify Account Data/Payments.json', data: '{"card":"CANARY_TRACK"}' },
      { name: 'Spotify Extended Streaming History/Streaming_History_Audio_2020_0.json', data: history },
    ]);
    const { aggregate } = await runImport([{ name: 'my_spotify_data.zip', blob: new Blob([zip.bytes as Uint8Array<ArrayBuffer>]) }], matcher);
    expect(aggregate.summary.playsMatched).toBe(2);
    expect(leaks(aggregate)).toEqual([]);
  });

  it('keeps no individual play time: dates only as first, last and a count per year', async () => {
    const { aggregate } = await runImport([file('Streaming_History_Audio_2020_0.json', history)], matcher);
    const flat = JSON.stringify(aggregate);
    for (const stamp of ['05:05:05', '2020-05-05', '2021-05-05']) expect(flat).not.toContain(stamp);
    for (const a of aggregate.artists) expect(Object.values(a.years).every((n) => Number.isInteger(n))).toBe(true);
  });

  it('puts only fixed messages in errors and warnings, never file text', async () => {
    const hostile = `[{"master_metadata_album_artist_name":"Radiohead","ms_played":99999,"username":"CANARY_USERNAME" "ip_addr":"203.0.113.7"}`;
    const { aggregate } = await runImport([file('Streaming_History_Audio_2020_0.json', hostile)], matcher);
    expect(leaks(aggregate)).toEqual([]);
    const errors: unknown[] = [];
    for (const bad of [file('Identity.json', '{"username":"CANARY_USERNAME"}'), file('notes.pdf', 'CANARY_TRACK')]) {
      await runImport([bad], matcher).catch((e: unknown) => errors.push(e));
    }
    expect(errors).toHaveLength(2);
    expect(leaks(errors.map((e) => (e as Error).message))).toEqual([]);
  });

  it('shows a name from an artist column only, so a CSV with a track column never leaks the track', async () => {
    const csv = 'artist,track,uts,ip\nUnknown Act,CANARY_TRACK,1551694272,203.0.113.7\n';
    const { aggregate } = await runImport([file('scrobbles.csv', csv)], matcher);
    expect(aggregate.summary.topUnmatched).toEqual([{ name: 'Unknown Act', plays: 1 }]);
    expect(leaks(aggregate)).toEqual([]);
  });
});

describe('what is stored', () => {
  it('writes the totals to IndexedDB only, without the unmatched names, and nothing to web storage', async () => {
    const { aggregate } = await runImport([file('Streaming_History_Audio_2020_0.json', history)], matcher);
    expect(aggregate.summary.topUnmatched).toEqual([{ name: 'Stranger Band', plays: 1 }]);
    const idb = fakeIndexedDB();
    const storage = createYouStorage(() => idb);
    expect(await storage.save(aggregate)).toBe(true);
    const stored = idb.peek('music-visual-you', 'totals', 'current') as { aggregate: YouAggregate };
    expect(stored.aggregate.summary.topUnmatched).toEqual([]);
    expect(JSON.stringify(stored)).not.toContain('Stranger Band');
    expect(leaks(stored)).toEqual([]);
    expect(storageCalls).toEqual([]);
  });
});
