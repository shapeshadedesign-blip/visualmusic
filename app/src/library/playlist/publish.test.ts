import { describe, expect, it } from 'vitest';
import { SpotifyError, type RequestOptions, type SpotifyClient } from '../providers/spotify';
import { cleanPlaylistName } from './name';
import { ADD_BATCH, batches, createPlaylist, findTracks, parseAlbumTracks, publishPlaylist } from './publish';

const id = (n: number, ch = 'a'): string => ch.repeat(21) + String(n % 10);
const uri = (n: number): string => `spotify:track:${id(n, 't')}`;

interface Call { url: string; init: RequestOptions | undefined }

function client(handler: (url: string, init?: RequestOptions) => unknown): { api: { client: SpotifyClient; apiBase: string }; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    api: {
      apiBase: 'https://api.test/v1',
      client: {
        async json(url, init) {
          calls.push({ url, init });
          const out = handler(url, init);
          if (out instanceof Error) throw out;
          return out;
        },
      },
    },
  };
}

describe('parseAlbumTracks', () => {
  it('takes the first usable track URIs up to the limit and skips local files and odd entries', () => {
    const body = { items: [{ uri: uri(1), is_local: true }, null, 7, { uri: 'spotify:episode:' + id(2) }, { uri: uri(3) }, { uri: uri(4) }, { uri: uri(5) }] };
    expect(parseAlbumTracks(body, 2)).toEqual([uri(3), uri(4)]);
  });

  it('refuses a body that is not a track list', () => {
    expect(() => parseAlbumTracks(null, 1)).toThrow(SpotifyError);
    expect(() => parseAlbumTracks({ items: 'x' }, 1)).toThrow(SpotifyError);
  });
});

describe('findTracks', () => {
  const ids = [id(1), id(2), id(3)];

  it('asks once per album for the number of tracks wanted, and returns them in album order', async () => {
    const { api, calls } = client((url) => ({ items: [{ uri: uri(Number(url.match(/albums\/a+(\d)/)?.[1])) }, { uri: uri(Number(url.match(/albums\/a+(\d)/)?.[1]) + 5) }] }));
    const out = await findTracks(api, ids, 2);
    expect(out.uris).toEqual([uri(1), uri(6), uri(2), uri(7), uri(3), uri(8)]);
    expect(out).toMatchObject({ albums: 3, missing: 0 });
    expect(calls).toHaveLength(3);
    expect(calls[0]?.url).toBe(`https://api.test/v1/albums/${id(1)}/tracks?limit=2`);
  });

  it('reports progress', async () => {
    const { api } = client(() => ({ items: [{ uri: uri(1) }] }));
    const seen: number[] = [];
    await findTracks(api, ids, 1, { onProgress: (d, t) => seen.push(d * 10 + t) });
    expect(seen).toEqual([13, 23, 33]);
  });

  it('counts an album with no tracks, or an ordinary failure, as missing and carries on', async () => {
    const { api } = client((url) => (url.includes(id(2)) ? new SpotifyError('network', 'Spotify answered 404') : url.includes(id(3)) ? { items: [] } : { items: [{ uri: uri(1) }] }));
    expect(await findTracks(api, ids, 1)).toEqual({ uris: [uri(1)], albums: 1, missing: 2 });
  });

  it('lists a track once when two albums share it', async () => {
    const { api } = client(() => ({ items: [{ uri: uri(1) }] }));
    expect(await findTracks(api, ids, 1)).toEqual({ uris: [uri(1)], albums: 1, missing: 2 });
  });

  it('does not ask for an id that is not a Spotify id', async () => {
    const { api, calls } = client(() => ({ items: [{ uri: uri(1) }] }));
    const out = await findTracks(api, ['../me', id(1)], 1);
    expect(calls).toHaveLength(1);
    expect(out.missing).toBe(1);
  });

  it('stops on a rate limit or a refusal', async () => {
    const limited = client(() => new SpotifyError('rate-limited', 'slow', 5000));
    await expect(findTracks(limited.api, ids, 1)).rejects.toMatchObject({ kind: 'rate-limited', retryAfterMs: 5000 });
    const refused = client(() => new SpotifyError('unauthorised', 'no'));
    await expect(findTracks(refused.api, ids, 1)).rejects.toMatchObject({ kind: 'unauthorised' });
  });

  it('treats every album failing as Spotify not answering', async () => {
    const { api } = client(() => new SpotifyError('network', 'down'));
    await expect(findTracks(api, ids, 1)).rejects.toMatchObject({ kind: 'network' });
  });

  it('clamps the tracks per album', async () => {
    const { api, calls } = client(() => ({ items: [{ uri: uri(1) }] }));
    await findTracks(api, [id(1)], 99);
    expect(calls[0]?.url.endsWith('limit=5')).toBe(true);
    await findTracks(api, [id(1)], 0);
    expect(calls[1]?.url.endsWith('limit=1')).toBe(true);
  });

  it('stops when cancelled', async () => {
    const ctl = new AbortController();
    ctl.abort();
    const { api, calls } = client(() => ({ items: [{ uri: uri(1) }] }));
    await expect(findTracks(api, ids, 1, { signal: ctl.signal })).rejects.toBeInstanceOf(SpotifyError);
    expect(calls).toHaveLength(0);
  });
});

describe('cleanPlaylistName', () => {
  it('folds whitespace, drops control characters and caps the length', () => {
    expect(cleanPlaylistName('  a\tb\n c  ')).toBe('a b c');
    expect(cleanPlaylistName('x\u0000y')).toBe('x y');
    expect(cleanPlaylistName('é'.repeat(150))?.length).toBe(100);
    expect(cleanPlaylistName(' \n ')).toBeNull();
  });
});

describe('batches', () => {
  it('splits into groups of at most the size', () => {
    expect(batches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(batches([], 2)).toEqual([]);
  });
});

describe('createPlaylist', () => {
  it('posts to /me/playlists with the visibility asked for and returns the id and link', async () => {
    const { api, calls } = client(() => ({ id: id(1), external_urls: { spotify: `https://open.spotify.com/playlist/${id(1)}` } }));
    const made = await createPlaylist(api, 'Mix', false);
    expect(made).toEqual({ id: id(1), url: `https://open.spotify.com/playlist/${id(1)}` });
    expect(calls[0]?.url).toBe('https://api.test/v1/me/playlists');
    expect(calls[0]?.init).toMatchObject({ method: 'POST', body: { name: 'Mix', public: false } });
  });

  it('refuses an id that is not a Spotify id, and keeps no link that is not on open.spotify.com', async () => {
    await expect(createPlaylist(client(() => ({ id: '../x' })).api, 'Mix', true)).rejects.toMatchObject({ kind: 'bad-response' });
    const odd = client(() => ({ id: id(1), external_urls: { spotify: 'https://evil.example/x' } }));
    expect((await createPlaylist(odd.api, 'Mix', true)).url).toBeNull();
    const js = client(() => ({ id: id(1), external_urls: { spotify: 'javascript:alert(1)' } }));
    expect((await createPlaylist(js.api, 'Mix', true)).url).toBeNull();
  });
});

describe('publishPlaylist', () => {
  const link = `https://open.spotify.com/playlist/${id(9)}`;
  const many = (n: number): string[] => Array.from({ length: n }, (_, i) => `spotify:track:${String(i).padStart(22, 'x')}`);

  it('creates the playlist and adds the tracks in batches of 100', async () => {
    const { api, calls } = client((url) => (url.endsWith('/me/playlists') ? { id: id(9), external_urls: { spotify: link } } : { snapshot_id: 's' }));
    const out = await publishPlaylist(api, { name: ' Mix ', isPublic: true, uris: many(250) });
    expect(out).toEqual({ status: 'done', url: link, tracks: 250 });
    const adds = calls.filter((c) => c.url.endsWith('/items'));
    expect(adds.map((c) => (c.init?.body as { uris: string[] }).uris.length)).toEqual([ADD_BATCH, ADD_BATCH, 50]);
    expect(calls[0]?.init?.body).toMatchObject({ name: 'Mix', public: true });
  });

  it('drops repeated and malformed URIs before counting', async () => {
    const { api } = client((url) => (url.endsWith('/me/playlists') ? { id: id(9) } : {}));
    const out = await publishPlaylist(api, { name: 'Mix', isPublic: false, uris: [...many(3), ...many(3), 'not a uri'] });
    expect(out).toMatchObject({ status: 'done', tracks: 3 });
  });

  it('creates nothing for an empty name or no tracks', async () => {
    const { api, calls } = client(() => ({}));
    expect(await publishPlaylist(api, { name: ' ', isPublic: false, uris: many(2) })).toMatchObject({ status: 'failed' });
    expect(await publishPlaylist(api, { name: 'Mix', isPublic: false, uris: [] })).toMatchObject({ status: 'failed' });
    expect(calls).toHaveLength(0);
  });

  it('reports a failure to create as failed, with the reason', async () => {
    const { api } = client(() => new SpotifyError('forbidden', 'no'));
    expect(await publishPlaylist(api, { name: 'Mix', isPublic: false, uris: many(2) })).toEqual({ status: 'failed', reason: 'forbidden' });
  });

  it('reports a stop part-way as partial, with the link and the count that went in', async () => {
    let adds = 0;
    const { api } = client((url) => {
      if (url.endsWith('/me/playlists')) return { id: id(9), external_urls: { spotify: link } };
      return ++adds === 2 ? new SpotifyError('rate-limited', 'slow', 4000) : {};
    });
    expect(await publishPlaylist(api, { name: 'Mix', isPublic: false, uris: many(150) })).toEqual({ status: 'partial', url: link, added: 100, of: 150, reason: 'rate-limited', retryAfterMs: 4000 });
  });
});
