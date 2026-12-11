import { describe, expect, it } from 'vitest';
import small from './fixtures/albums-small.json';
import { AlbumFormatError, albumRecord, albumsOfArtist, albumsOfGenre, artistSlots, decodeAlbums, hasArtistSlot, ownerNodes } from './albumData';

const clone = (): Record<string, any> => structuredClone(small) as Record<string, any>;

describe('decodeAlbums', () => {
  const d = decodeAlbums(small);

  it('reads the album table with accents, quotes and missing values intact', () => {
    expect(d.count).toBe(6);
    const r = albumRecord(d, 2);
    expect(r.title).toBe('Björk: Débüt & Co. / "Live" #1?');
    expect(r.apple).toBe(1498084856);
    expect(r.spotify).toBeNull();
    expect(albumRecord(d, 5).year).toBeNull();
  });

  it('lists an artist\'s albums oldest first, whatever order the file has them in', () => {
    expect(albumsOfArtist(d, 10)).toEqual([3, 1, 0]);
  });

  it('lists start-here albums early to late for a genre node', () => {
    expect(albumsOfGenre(d, 2)).toEqual([4, 1]);
    expect(albumsOfGenre(d, 5)).toEqual([3, 0]);
  });

  it('returns nothing for a genre without a list, an artist without albums, and nodes outside the artist slots', () => {
    expect(albumsOfGenre(d, 3)).toEqual([]);
    expect(albumsOfArtist(d, 12)).toEqual([]);
    expect(albumsOfArtist(d, 9)).toEqual([]);
    expect(albumsOfArtist(d, 13)).toEqual([]);
    expect(hasArtistSlot(d, 12)).toBe(true);
    expect(hasArtistSlot(d, 13)).toBe(false);
    expect(artistSlots(d)).toBe(3);
  });

  it('derives the album-to-artist reference, including an album shared by two artists', () => {
    expect(ownerNodes(d, 3)).toEqual([10, 11]);
    expect(ownerNodes(d, 0)).toEqual([10]);
    expect(ownerNodes(d, 5)).toEqual([]);
  });

  it('sorts undated albums last and breaks ties by title', () => {
    const f = clone();
    f.albums.year = [1990, 1990, null, 1990, 1980, null];
    f.albums.title = ['b', 'a', 'z', 'c', 'x', 'y'];
    f.artists = { firstNode: 10, start: [0, 6, 6, 6], albums: [0, 1, 2, 3, 4, 5] };
    expect(albumsOfArtist(decodeAlbums(f), 10)).toEqual([4, 1, 0, 3, 5, 2]);
  });
});

describe('decodeAlbums on a bad file', () => {
  it('rejects another format or version', () => {
    expect(() => decodeAlbums({ ...clone(), formatVersion: 2 })).toThrow(AlbumFormatError);
    expect(() => decodeAlbums({ ...clone(), format: 'other' })).toThrow(/unsupported/);
    expect(() => decodeAlbums(null)).toThrow(AlbumFormatError);
  });

  it('rejects columns of different length', () => {
    const f = clone();
    f.albums.year.pop();
    expect(() => decodeAlbums(f)).toThrow(/differ in length/);
  });

  it('rejects a column with a value of the wrong type', () => {
    const f = clone();
    f.albums.apple[0] = '6792047716';
    expect(() => decodeAlbums(f)).toThrow(/column apple/);
  });

  it('rejects offsets that do not span the list, fall, or point at a missing album', () => {
    let f = clone();
    f.artists.start = [0, 3, 5, 4];
    expect(() => decodeAlbums(f)).toThrow(AlbumFormatError);
    f = clone();
    f.artists.albums = [0, 1, 3, 3, 99];
    expect(() => decodeAlbums(f)).toThrow(/does not exist/);
    f = clone();
    f.genres.start = [0, 2, 3];
    expect(() => decodeAlbums(f)).toThrow(/span/);
  });

  it('rejects genre nodes that are not ascending', () => {
    const f = clone();
    f.genres.nodes = [5, 2];
    expect(() => decodeAlbums(f)).toThrow(/ascending/);
  });
});

describe('decodeAlbums on malformed numbers', () => {
  // Int32Array.from turns NaN, null and numeric strings into 0 and wraps large values, which would pass as valid indices.
  const bad: Array<[string, unknown]> = [
    ['NaN', Number.NaN],
    ['null', null],
    ['a numeric string', '3'],
    ['a boolean', true],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['a fraction', 1.5],
    ['a negative number', -1],
    ['2^31 + 1, which would wrap to a negative index', 2 ** 31 + 1],
    ['2^32 + 1, which would wrap to 1', 2 ** 32 + 1],
  ];

  it.each(bad)('rejects %s in an artist album list', (_, value) => {
    const f = clone();
    f.artists.albums[1] = value;
    expect(() => decodeAlbums(f)).toThrow(AlbumFormatError);
  });

  it.each(bad)('rejects %s in the artist offsets', (_, value) => {
    const f = clone();
    f.artists.start[1] = value;
    expect(() => decodeAlbums(f)).toThrow(AlbumFormatError);
  });

  it.each(bad)('rejects %s in the genre lists and genre nodes', (_, value) => {
    for (const where of ['albums', 'start', 'nodes']) {
      const f = clone();
      f.genres[where][1] = value;
      expect(() => decodeAlbums(f), where).toThrow(AlbumFormatError);
    }
  });

  it.each(bad)('rejects %s as the first artist node', (_, value) => {
    const f = clone();
    f.artists.firstNode = value;
    expect(() => decodeAlbums(f)).toThrow(AlbumFormatError);
  });

  it('accepts the largest value an Int32Array holds as a node number', () => {
    const f = clone();
    f.genres.nodes = [2, 2 ** 31 - 1];
    expect(decodeAlbums(f).genreNodes[1]).toBe(2 ** 31 - 1);
  });
});

describe('decodeAlbums on truncated or reordered lists', () => {
  it('rejects an offsets array that no longer ends at the list length, or has the wrong number of rows', () => {
    let f = clone();
    f.artists.start = [0, 3, 4];
    expect(() => decodeAlbums(f)).toThrow(AlbumFormatError);
    f = clone();
    f.genres.start = [0, 2];
    expect(() => decodeAlbums(f)).toThrow(/offsets for 2 rows/);
  });

  it('rejects a flat list cut short or padded, and a missing list', () => {
    let f = clone();
    f.artists.albums = [0, 1, 3, 3];
    expect(() => decodeAlbums(f)).toThrow(/span/);
    f = clone();
    f.genres.albums = [1, 4, 0, 3, 2];
    expect(() => decodeAlbums(f)).toThrow(/span/);
    f = clone();
    delete f.artists.albums;
    expect(() => decodeAlbums(f)).toThrow(/missing/);
  });

  it('rejects offsets that start above 0 or fall partway through', () => {
    let f = clone();
    f.artists.start = [1, 3, 5, 5];
    expect(() => decodeAlbums(f)).toThrow(/span/);
    f = clone();
    f.genres.start = [0, 3, 2, 4];
    f.genres.nodes = [2, 5, 7];
    expect(() => decodeAlbums(f)).toThrow(/fall/);
  });

  it('rejects album columns cut short', () => {
    const f = clone();
    f.albums.title.length = 3;
    expect(() => decodeAlbums(f)).toThrow(/differ in length/);
  });

  it('rejects genre nodes that repeat', () => {
    const f = clone();
    f.genres.nodes = [2, 2];
    expect(() => decodeAlbums(f)).toThrow(/ascending/);
  });
});
