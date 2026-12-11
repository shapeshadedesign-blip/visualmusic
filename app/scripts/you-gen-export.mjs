// Writes a synthetic Spotify extended-history export for scale tests: node scripts/you-gen-export.mjs <out-dir> [plays] [files]
// Synthetic, built from the documented field list: real artist names from the bundle (long-tail by notability),
// made-up tracks, usernames and IP addresses (documentation ranges). Output goes outside the repository; do not commit it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { dataDir } from './you-lib.mjs';

const out = process.argv[2];
if (!out) throw new Error('usage: you-gen-export.mjs <out-dir> [plays] [files]');
const PLAYS = Number(process.argv[3] ?? 227_000);
const FILES = Number(process.argv[4] ?? 20);

let seed = 20261211;
const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

const labels = JSON.parse(readFileSync(join(dataDir, 'labels.json'), 'utf8')).labels;
const nodesBin = readFileSync(join(dataDir, 'nodes.bin'));
const manifest = JSON.parse(readFileSync(join(dataDir, 'manifest.json'), 'utf8'));
const kindCol = manifest.files.find((f) => f.name === 'nodes.bin').columns.find((c) => c.name === 'kind');
const artists = [];
for (let i = 0; i < labels.length; i++) if (nodesBin[kindCol.byteOffset + i] === 1) artists.push(labels[i]);

// Zipf-like long tail over the 6000 most notable artists, shuffled so notability is not the same as listening.
const pool = artists.slice(0, 6000);
for (let i = pool.length - 1; i > 0; i--) {
  const j = Math.floor(rnd() * (i + 1));
  [pool[i], pool[j]] = [pool[j], pool[i]];
}
const cum = [];
let acc = 0;
for (let i = 0; i < pool.length; i++) cum.push((acc += 1 / (i + 5) ** 1.05));
const pick = () => {
  const x = rnd() * acc;
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return pool[lo];
};

const platforms = ['iOS 17.2 (iPhone15,2)', 'Android OS 14 API 34 (samsung, SM-S918B)', 'OS X 14.2.1 [arm 2]', 'Windows 11 (10.0.22631; x64)', 'web_player linux unknown web_player'];
const albums = ['Hits', 'Live', 'Remastered', 'Deluxe', 'Vol. 2', 'Demos'];
const start = Date.UTC(2012, 0, 1);
const span = Date.UTC(2026, 10, 30) - start;

function row(ts) {
  const base = {
    ts: new Date(ts).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    username: 'canary_user_8271',
    platform: platforms[Math.floor(rnd() * platforms.length)],
    ms_played: 0,
    conn_country: ['PT', 'GB', 'US', 'DE'][Math.floor(rnd() * 4)],
    ip_addr: `203.0.113.${Math.floor(rnd() * 250)}`,
    master_metadata_track_name: null,
    master_metadata_album_artist_name: null,
    master_metadata_album_album_name: null,
    spotify_track_uri: null,
    episode_name: null,
    episode_show_name: null,
    spotify_episode_uri: null,
    reason_start: ['trackdone', 'clickrow', 'fwdbtn', 'playbtn'][Math.floor(rnd() * 4)],
    reason_end: ['trackdone', 'fwdbtn', 'endplay', 'logout'][Math.floor(rnd() * 4)],
    shuffle: rnd() < 0.5,
    skipped: rnd() < 0.2,
    offline: false,
    offline_timestamp: 0,
    incognito_mode: false,
  };
  const r = rnd();
  if (r < 0.05) {
    base.ms_played = 600_000 + Math.floor(rnd() * 2_000_000);
    base.episode_name = `Canary Episode ${Math.floor(rnd() * 900)}`;
    base.episode_show_name = 'Canary Show';
    base.spotify_episode_uri = `spotify:episode:${Math.floor(rnd() * 1e15).toString(36).padStart(22, '0')}`;
    return base;
  }
  // About 8% of plays carry a name that is not in the bundle.
  const artist = rnd() < 0.08 ? `Unlisted Artist ${Math.floor(rnd() ** 2 * 3000)}` : pick();
  base.ms_played = rnd() < 0.15 ? Math.floor(rnd() * 29_000) : 30_000 + Math.floor(rnd() * 330_000);
  base.master_metadata_track_name = `Canary Track ${Math.floor(rnd() * 1e6)}`;
  base.master_metadata_album_artist_name = artist;
  base.master_metadata_album_album_name = `${artist} ${albums[Math.floor(rnd() * albums.length)]}`;
  base.spotify_track_uri = `spotify:track:${Math.floor(rnd() * 1e15).toString(36).padStart(22, '0')}`;
  return base;
}

const times = Array.from({ length: PLAYS }, () => start + Math.floor(rnd() * span)).sort((a, b) => a - b);
const rows = times.map(row);
mkdirSync(out, { recursive: true });
const per = Math.ceil(PLAYS / FILES);
const files = [];
let total = 0;
for (let f = 0; f < FILES; f++) {
  const slice = rows.slice(Math.max(0, f * per - 300), (f + 1) * per); // the same 300 rows also close the previous file
  const y0 = slice[0].ts.slice(0, 4);
  const y1 = slice[slice.length - 1].ts.slice(0, 4);
  const name = `Streaming_History_Audio_${y0}-${y1}_${f}.json`;
  const text = JSON.stringify(slice, null, 2);
  writeFileSync(join(out, name), text);
  files.push({ name, text });
  total += text.length;
}
console.log(`wrote ${FILES} files, ${(total / 1e6).toFixed(1)} MB, ${PLAYS} plays (+${(FILES - 1) * 300} overlapping rows)`);

// A zip of the same files plus decoy account-data files, written by hand (deflate).
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const entries = [
  { name: 'Spotify Account Data/Identity.json', data: Buffer.from('{"displayName":"Canary Person","email":"canary@example.test"}') },
  { name: 'Spotify Account Data/Payments.json', data: Buffer.from('{"card":"canary-0000"}') },
  ...files.map((f) => ({ name: `Spotify Extended Streaming History/${f.name}`, data: Buffer.from(f.text) })),
];
const parts = [];
const central = [];
let offset = 0;
for (const e of entries) {
  const body = deflateRawSync(e.data, { level: 6 });
  const name = Buffer.from(e.name);
  const crc = crc32(e.data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(0x21, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(e.data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const c = Buffer.alloc(46);
  c.writeUInt32LE(0x02014b50, 0);
  c.writeUInt16LE(20, 4);
  c.writeUInt16LE(20, 6);
  c.writeUInt16LE(8, 10);
  c.writeUInt16LE(0x21, 14);
  c.writeUInt32LE(crc, 16);
  c.writeUInt32LE(body.length, 20);
  c.writeUInt32LE(e.data.length, 24);
  c.writeUInt16LE(name.length, 28);
  c.writeUInt32LE(offset, 42);
  central.push(c, name);
  parts.push(local, name, body);
  offset += 30 + name.length + body.length;
}
const dir = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(entries.length, 8);
end.writeUInt16LE(entries.length, 10);
end.writeUInt32LE(dir.length, 12);
end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...parts, dir, end]);
writeFileSync(join(out, 'my_spotify_data.zip'), zip);
console.log(`zip ${(zip.length / 1e6).toFixed(1)} MB`);
