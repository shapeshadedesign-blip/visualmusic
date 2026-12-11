import { describe, expect, it } from 'vitest';
import { PLATFORM_KEY, PlatformPreference, readPlatform, writePlatform } from './preference';

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

const blocked = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
};

describe('platform preference storage', () => {
  it('uses one key and stores only the platform id', () => {
    const s = memoryStore();
    expect(writePlatform(s, 'spotify')).toBe(true);
    expect([...s.data.entries()]).toEqual([[PLATFORM_KEY, 'spotify']]);
    expect(readPlatform(s)).toBe('spotify');
  });

  it('ignores an unknown or tampered stored value', () => {
    expect(readPlatform(memoryStore({ [PLATFORM_KEY]: 'napster' }))).toBeNull();
    expect(readPlatform(memoryStore({ [PLATFORM_KEY]: '<img src=x>' }))).toBeNull();
    expect(readPlatform(memoryStore())).toBeNull();
  });

  it('copes with blocked or missing storage', () => {
    expect(readPlatform(blocked)).toBeNull();
    expect(writePlatform(blocked, 'tidal')).toBe(false);
    expect(readPlatform(null)).toBeNull();
    expect(writePlatform(null, 'tidal')).toBe(false);
  });

  it('starts from the stored choice, saves changes and tells listeners once', () => {
    const s = memoryStore({ [PLATFORM_KEY]: 'apple' });
    const pref = new PlatformPreference(s);
    expect(pref.get()).toBe('apple');
    const seen: (string | null)[] = [];
    pref.onChange((p) => seen.push(p));
    pref.set('apple');
    pref.set('youtube');
    expect(seen).toEqual(['youtube']);
    expect(s.data.get(PLATFORM_KEY)).toBe('youtube');
  });

  it('keeps the choice for the page when storage is blocked', () => {
    const pref = new PlatformPreference(blocked);
    expect(pref.get()).toBeNull();
    pref.set('tidal');
    expect(pref.get()).toBe('tidal');
  });
});
