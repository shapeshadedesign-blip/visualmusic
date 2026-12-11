import { describe, expect, it } from 'vitest';
import { ArtistMatcher, buildMatcherData, bundleKeyOf } from './matcher';
import { normaliseName } from './normalize';
import { TEST_MANIFEST } from '../testing/fixtures';
import { matcherOf } from './testkit';

describe('normaliseName', () => {
  it.each([
    ['Björk', 'bjork'],
    ['Sigur Rós', 'sigur ros'],
    ['Beyoncé', 'beyonce'],
    ['Motörhead', 'motorhead'],
    ['Mötley Crüe', 'motley crue'],
    ['Bjørk', 'bjork'],
    ['Ænima', 'aenima'],
    ['Simon & Garfunkel', 'simon and garfunkel'],
    ['Simon and Garfunkel', 'simon and garfunkel'],
    ['The Beatles', 'beatles'],
    ['THE BEATLES', 'beatles'],
    ['Run-D.M.C.', 'run dmc'],
    ['Run DMC', 'run dmc'],
    ['AC/DC', 'ac dc'],
    ['Guns N’ Roses', 'guns n roses'],
    ["Guns N' Roses", 'guns n roses'],
    ['  Fela   Kuti ', 'fela kuti'],
    ['Ｂｅａｔｌｅｓ', 'beatles'],
  ])('maps %s to %s', (raw, key) => {
    expect(normaliseName(raw)).toBe(key);
  });

  it('keeps "The" when it is the whole name, and drops it only at the start', () => {
    expect(normaliseName('The The')).toBe('the');
    expect(normaliseName('Bathe The Moon')).toBe('bathe the moon');
  });

  it('keeps a punctuation-only name usable instead of returning an empty key', () => {
    expect(normaliseName('!!!')).toBe('!!!');
    expect(normaliseName('   ')).toBe('');
  });

  it('keeps non-Latin names distinct instead of stripping them', () => {
    expect(normaliseName('宇多田ヒカル')).not.toBe('');
    expect(normaliseName('Кино')).toBe('кино');
  });
});

describe('artist index', () => {
  it('matches across diacritics, case, "The" and ampersands', () => {
    const m = new ArtistMatcher(matcherOf(['Sigur Rós', 'The Beatles', 'Simon & Garfunkel']));
    expect(m.match('sigur ros')?.node).toBe(0);
    expect(m.match('the beatles')?.node).toBe(1);
    expect(m.match('Simon and Garfunkel')?.node).toBe(2);
    expect(m.match('Nobody Known')).toBeNull();
  });

  it('takes the most connected artist among same-name artists and flags the key as ambiguous', () => {
    const m = new ArtistMatcher(matcherOf([['Nirvana', 5], ['Nirvana', 90], ['Nirvana', 12], ['Cream', 7]]));
    expect(m.match('NIRVANA')).toEqual({ node: 1, ambiguous: true });
    expect(m.match('Cream')).toEqual({ node: 3, ambiguous: false });
  });

  it('breaks a connection tie towards the lower node index (the more notable one)', () => {
    const m = new ArtistMatcher(matcherOf([['Genesis', 10], ['Genesis', 10]]));
    expect(m.match('Genesis')?.node).toBe(0);
  });

  it('indexes artist nodes only, not genres, and skips blank names', () => {
    const manifest = { ...TEST_MANIFEST, files: [] };
    const data = buildMatcherData({ manifest, nodes: { kind: Uint8Array.of(0, 1, 1), degree: Uint16Array.of(1, 1, 1) } }, ['Jazz', 'Miles Davis', '']);
    const m = new ArtistMatcher(data);
    expect(m.match('Jazz')).toBeNull();
    expect(m.match('Miles Davis')?.node).toBe(1);
    expect(data.keys).toEqual(['miles davis']);
  });

  it('does no fuzzy matching: a one-letter difference is a miss', () => {
    const m = new ArtistMatcher(matcherOf(['Radiohead']));
    expect(m.match('Radiohed')).toBeNull();
  });

  it('keys the bundle by the manifest checksums and node counts', () => {
    const a = { ...TEST_MANIFEST, files: [{ name: 'nodes.bin', bytes: 1, sha256: 'x', rows: 1 }] };
    const b = { ...a, files: [{ name: 'nodes.bin', bytes: 1, sha256: 'y', rows: 1 }] };
    const c = { ...a, counts: { ...a.counts, nodes: 5 } };
    expect(bundleKeyOf(a)).not.toBe(bundleKeyOf(b));
    expect(bundleKeyOf(a)).not.toBe(bundleKeyOf(c));
    expect(bundleKeyOf(a)).toBe(bundleKeyOf({ ...a }));
  });
});
