import { describe, expect, it } from 'vitest';
import {
  FALLBACK_ORDER, choosePlayback, chooseOpen, deepLink, embedSpec, searchLink, searchText, validId, validUpc,
  type LinkableAlbum,
} from './platforms';

const SPOTIFY = '1tz56fpDq8Smnksv0ABmCP';
const YOUTUBE = 'OLAK5uy_k6zC-fbBst0G1wuzPuhALRGNOsNK1zX70';

const album = (over: Partial<LinkableAlbum> = {}): LinkableAlbum => ({ title: 'Rubber Soul', upc: null, spotify: null, apple: null, tidal: null, youtube: null, ...over });

describe('validId', () => {
  it('accepts well-formed ids, numbers or strings for Apple and Tidal', () => {
    expect(validId('apple', 6792047716)).toBe('6792047716');
    expect(validId('tidal', '564182517')).toBe('564182517');
    expect(validId('spotify', SPOTIFY)).toBe(SPOTIFY);
    expect(validId('youtube', YOUTUBE)).toBe(YOUTUBE);
  });

  it('rejects ids that could change a URL or are the wrong shape', () => {
    expect(validId('spotify', `${SPOTIFY.slice(0, 21)}/`)).toBeNull();
    expect(validId('spotify', SPOTIFY.slice(1))).toBeNull();
    expect(validId('spotify', `${SPOTIFY}x`)).toBeNull();
    expect(validId('apple', '12 34')).toBeNull();
    expect(validId('apple', '0123')).toBeNull();
    expect(validId('apple', 1.5)).toBeNull();
    expect(validId('apple', -4)).toBeNull();
    expect(validId('apple', '../../x')).toBeNull();
    expect(validId('tidal', '1234567890123456')).toBeNull();
    expect(validId('youtube', 'OLAK5uy_short')).toBeNull();
    expect(validId('youtube', `${YOUTUBE}&autoplay=1`)).toBeNull();
    expect(validId('youtube', `PL${YOUTUBE.slice(2)}`)).toBeNull();
    expect(validId('spotify', null)).toBeNull();
    expect(validId('spotify', { toString: () => SPOTIFY })).toBeNull();
  });

  it('checks barcodes as 12 or 13 digits', () => {
    expect(validUpc('028942715523')).toBe('028942715523');
    expect(validUpc('5099902988320')).toBe('5099902988320');
    expect(validUpc('12345')).toBeNull();
    expect(validUpc('02894271552a')).toBeNull();
    expect(validUpc(null)).toBeNull();
  });
});

describe('deepLink', () => {
  it('builds each platform\'s album URL from the id', () => {
    expect(deepLink('spotify', SPOTIFY)).toBe(`https://open.spotify.com/album/${SPOTIFY}`);
    expect(deepLink('apple', 6792047716)).toBe('https://music.apple.com/album/6792047716');
    expect(deepLink('tidal', 564182517)).toBe('https://tidal.com/album/564182517');
    expect(deepLink('youtube', YOUTUBE)).toBe(`https://music.youtube.com/playlist?list=${YOUTUBE}`);
  });

  it('returns null rather than a URL when the id fails validation', () => {
    expect(deepLink('spotify', 'abc')).toBeNull();
    expect(deepLink('apple', '1/../2')).toBeNull();
    expect(deepLink('youtube', 'OLAK5uy_x')).toBeNull();
  });
});

describe('searchLink', () => {
  it('encodes artist and title for each platform', () => {
    expect(searchLink('spotify', 'The Beatles', 'Help!')).toBe('https://open.spotify.com/search/The%20Beatles%20Help!');
    expect(searchLink('apple', 'The Beatles', 'Help!')).toBe('https://music.apple.com/search?term=The%20Beatles%20Help!');
    expect(searchLink('tidal', 'The Beatles', 'Help!')).toBe('https://tidal.com/search?q=The%20Beatles%20Help!');
    expect(searchLink('youtube', 'The Beatles', 'Help!')).toBe('https://music.youtube.com/search?q=The%20Beatles%20Help!');
  });

  it('keeps awkward titles from changing the URL: ampersands, hashes, slashes, quotes, question marks', () => {
    const url = searchLink('tidal', 'Björk', 'Débüt & Co. / "Live" #1? 100%');
    expect(url).toBe('https://tidal.com/search?q=Bj%C3%B6rk%20D%C3%A9b%C3%BCt%20%26%20Co.%20%2F%20%22Live%22%20%231%3F%20100%25');
    expect(new URL(url).searchParams.get('q')).toBe('Björk Débüt & Co. / "Live" #1? 100%');
    expect(new URL(searchLink('spotify', null, 'a/b?c#d')).pathname).toBe('/search/a%2Fb%3Fc%23d');
  });

  it('does not throw on a lone surrogate and drops control and direction-override characters', () => {
    expect(() => searchLink('apple', 'A', 'bad \uD800 title')).not.toThrow();
    expect(searchText('A', 'x\u202Ey\u0000z\n w')).toBe('A x y z w');
  });

  it.each([0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x0085, 0x009f, 0x007f])(
    'strips the control or direction character with code point %i from search text',
    (code) => {
      const c = String.fromCodePoint(code);
      expect(searchText('A', `x${c}y`)).toBe('A x y');
    },
  );

  it('keeps characters just outside the stripped ranges', () => {
    expect(searchText(null, 'a\u2029b\u206Ac\u00A0d')).toBe('a b\u206Ac d');
  });

  it('caps very long titles without cutting a character in half', () => {
    const title = '𝄞'.repeat(500);
    const text = searchText(null, title);
    expect(Array.from(text)).toHaveLength(200);
    expect(() => encodeURIComponent(text)).not.toThrow();
  });

  it('works without an artist', () => {
    expect(searchText(null, 'Help!')).toBe('Help!');
    expect(searchText('  ', 'Help!')).toBe('Help!');
  });
});

describe('embedSpec', () => {
  it('builds the embed URL of each provider with a minimal allow list and a sandbox without top navigation', () => {
    expect(embedSpec('spotify', SPOTIFY)?.url).toBe(`https://open.spotify.com/embed/album/${SPOTIFY}`);
    expect(embedSpec('apple', 6792047716)?.url).toBe('https://embed.music.apple.com/us/album/6792047716');
    expect(embedSpec('tidal', 564182517)?.url).toBe('https://embed.tidal.com/albums/564182517');
    expect(embedSpec('youtube', YOUTUBE)?.url).toBe(`https://www.youtube-nocookie.com/embed/videoseries?list=${YOUTUBE}`);
    for (const [p, id] of [['spotify', SPOTIFY], ['apple', 6792047716], ['tidal', 564182517], ['youtube', YOUTUBE]] as const) {
      const s = embedSpec(p, id);
      expect(s?.allow).toContain('encrypted-media');
      expect(s?.sandbox).not.toContain('allow-top-navigation');
      expect(s?.sandbox).toContain('allow-scripts');
    }
  });

  it('returns null for an invalid id so no frame is built', () => {
    expect(embedSpec('spotify', 'x')).toBeNull();
    expect(embedSpec('youtube', '"><script>')).toBeNull();
  });
});

describe('choosePlayback (fallback order)', () => {
  it('uses the chosen platform when it has an id', () => {
    expect(choosePlayback(album({ spotify: SPOTIFY, tidal: 5 }), 'tidal', undefined)).toEqual({ kind: 'embed', platform: 'tidal', id: '5', fallback: false });
  });

  it('ignores an invalid id on the chosen platform and falls back', () => {
    expect(choosePlayback(album({ spotify: 'bad', tidal: 5 }), 'spotify', undefined)).toEqual({ kind: 'embed', platform: 'tidal', id: '5', fallback: true });
  });

  it('asks for a barcode lookup first when Apple Music is chosen, has no id and the album has a barcode', () => {
    const a = album({ upc: '028942715523', spotify: SPOTIFY });
    expect(choosePlayback(a, 'apple', undefined)).toEqual({ kind: 'lookup', upc: '028942715523' });
  });

  it('uses the id found by the lookup, then falls back to another platform when the lookup found nothing', () => {
    const a = album({ upc: '028942715523', spotify: SPOTIFY });
    expect(choosePlayback(a, 'apple', '4343464')).toEqual({ kind: 'embed', platform: 'apple', id: '4343464', fallback: false });
    expect(choosePlayback(a, 'apple', null)).toEqual({ kind: 'embed', platform: 'spotify', id: SPOTIFY, fallback: true });
  });

  it('does not look up for other platforms, or without a valid barcode', () => {
    expect(choosePlayback(album({ upc: '028942715523', tidal: 7 }), 'spotify', undefined)).toEqual({ kind: 'embed', platform: 'tidal', id: '7', fallback: true });
    expect(choosePlayback(album({ upc: '123', spotify: SPOTIFY }), 'apple', undefined)).toEqual({ kind: 'embed', platform: 'spotify', id: SPOTIFY, fallback: true });
  });

  it('tries other platforms in the fixed order: Spotify, Tidal, YouTube Music, Apple Music', () => {
    expect(FALLBACK_ORDER).toEqual(['spotify', 'tidal', 'youtube', 'apple']);
    const all = album({ spotify: SPOTIFY, tidal: 5, youtube: YOUTUBE, apple: 9 });
    expect(choosePlayback({ ...all, tidal: null }, 'apple', undefined)).toMatchObject({ platform: 'apple', fallback: false });
    expect(choosePlayback({ ...all, apple: null, tidal: null, spotify: null }, 'tidal', undefined)).toMatchObject({ platform: 'youtube', fallback: true });
    expect(choosePlayback({ ...all, spotify: null, youtube: null }, 'youtube', undefined)).toMatchObject({ platform: 'tidal', fallback: true });
    expect(choosePlayback({ ...all, spotify: null, tidal: null, youtube: null }, 'tidal', undefined)).toMatchObject({ platform: 'apple', fallback: true });
  });

  it('plays nothing when no platform has an id', () => {
    expect(choosePlayback(album(), 'tidal', undefined)).toEqual({ kind: 'none' });
    expect(choosePlayback(album({ upc: '028942715523' }), 'apple', null)).toEqual({ kind: 'none' });
  });
});

describe('chooseOpen', () => {
  it('builds a Search link without the artist when the name is not known yet, and with it once it is', () => {
    const a = album({ title: 'Help!' });
    expect(chooseOpen(a, 'tidal', null, undefined)).toMatchObject({ kind: 'search', url: 'https://tidal.com/search?q=Help!' });
    expect(chooseOpen(a, 'tidal', 'The Beatles', undefined)).toMatchObject({ kind: 'search', url: 'https://tidal.com/search?q=The%20Beatles%20Help!' });
  });

  it('gives the same direct link whether or not the artist name is known', () => {
    const a = album({ spotify: SPOTIFY });
    expect(chooseOpen(a, 'spotify', null, undefined)).toEqual(chooseOpen(a, 'spotify', 'The Beatles', undefined));
  });

  it('links straight to the album when the chosen platform has an id', () => {
    expect(chooseOpen(album({ spotify: SPOTIFY }), 'spotify', 'The Beatles', undefined)).toEqual({ kind: 'link', platform: 'spotify', url: `https://open.spotify.com/album/${SPOTIFY}` });
  });

  it('becomes a search link when the chosen platform has no id, even if another has', () => {
    expect(chooseOpen(album({ spotify: SPOTIFY, title: 'Help!' }), 'tidal', 'The Beatles', undefined)).toEqual({ kind: 'search', platform: 'tidal', url: 'https://tidal.com/search?q=The%20Beatles%20Help!' });
  });

  it('asks for a lookup for Apple Music with a barcode, then links or searches depending on the answer', () => {
    const a = album({ upc: '028942715523', title: 'Messe' });
    expect(chooseOpen(a, 'apple', 'Bach', undefined)).toEqual({ kind: 'lookup', upc: '028942715523' });
    expect(chooseOpen(a, 'apple', 'Bach', '6812041311')).toEqual({ kind: 'link', platform: 'apple', url: 'https://music.apple.com/album/6812041311' });
    expect(chooseOpen(a, 'apple', 'Bach', null)).toMatchObject({ kind: 'search', platform: 'apple' });
  });

  it('never builds a link from an invalid id', () => {
    expect(chooseOpen(album({ apple: 0 }), 'apple', 'A', undefined)).toMatchObject({ kind: 'search' });
  });
});
