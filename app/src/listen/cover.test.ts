import { describe, expect, it } from 'vitest';
import { coverUrl } from './cover';

describe('coverUrl', () => {
  it('builds the Cover Art Archive front-250 URL for a release group id', () => {
    expect(coverUrl('3d2342c6-ed72-425f-8cf5-c1a102a08c97')).toBe('https://coverartarchive.org/release-group/3d2342c6-ed72-425f-8cf5-c1a102a08c97/front-250');
  });

  it('refuses anything that is not a lowercase UUID', () => {
    expect(coverUrl('../../etc')).toBeNull();
    expect(coverUrl('3D2342C6-ED72-425F-8CF5-C1A102A08C97')).toBeNull();
    expect(coverUrl('')).toBeNull();
  });
});
