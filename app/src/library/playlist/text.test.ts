import { describe, expect, it } from 'vitest';
import { RESUME_KEY, RESUME_TTL_MS, saveSelection, takeSelection } from './resume';
import { builderAction, confirmationText, suggestName } from './text';

describe('suggestName', () => {
  it('lists up to three names and counts the rest', () => {
    expect(suggestName([])).toBe('Visual Music: a selection');
    expect(suggestName(['rock'])).toBe('Visual Music: rock');
    expect(suggestName(['rock', 'jazz'])).toBe('Visual Music: rock and jazz');
    expect(suggestName(['rock', 'jazz', 'punk'])).toBe('Visual Music: rock, jazz and punk');
    expect(suggestName(['a', 'b', 'c', 'd', 'e'])).toBe('Visual Music: a, b, c and 2 more');
  });

  it('stays within what Spotify allows', () => {
    expect(suggestName(['x'.repeat(300)]).length).toBeLessThanOrEqual(100);
  });
});

describe('confirmationText', () => {
  it('says what was found and what was left out', () => {
    expect(confirmationText({ uris: [1, 2, 3], albums: 2, missing: 0 })).toBe('3 tracks from 2 albums.');
    expect(confirmationText({ uris: [1], albums: 1, missing: 1 })).toBe('1 track from 1 album. 1 album had no tracks Spotify would list, so it was left out.');
    expect(confirmationText({ uris: [1, 2], albums: 1, missing: 3 })).toContain('3 albums had no tracks');
  });
});

function store() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}

describe('saved selection', () => {
  it('comes back once, and is gone after being read', () => {
    const s = store();
    expect(saveSelection(s, [3, 5], 1000)).toBe(true);
    expect(takeSelection(s, 2000, 10)).toEqual([3, 5]);
    expect(s.data.has(RESUME_KEY)).toBe(false);
    expect(takeSelection(s, 2000, 10)).toEqual([]);
  });

  it('is dropped when old, from the future or unreadable, and the entry is removed anyway', () => {
    for (const [saved, now] of [[0, RESUME_TTL_MS + 1], [10_000_000, 0]] as const) {
      const s = store();
      saveSelection(s, [1], saved);
      expect(takeSelection(s, now, 10)).toEqual([]);
      expect(s.data.size).toBe(0);
    }
    const s = store();
    s.data.set(RESUME_KEY, '{not json');
    expect(takeSelection(s, 1, 10)).toEqual([]);
    expect(s.data.size).toBe(0);
  });

  it('keeps only whole numbers that are nodes of this map, once each', () => {
    const s = store();
    s.data.set(RESUME_KEY, JSON.stringify({ nodes: [1, 1, -1, 99, 2.5, '3', 4], savedAt: 1000 }));
    expect(takeSelection(s, 1000, 10)).toEqual([1, 4]);
  });

  it('copes with no storage', () => {
    expect(saveSelection(null, [1], 0)).toBe(false);
    expect(takeSelection(null, 0, 10)).toEqual([]);
  });
});

describe('builderAction', () => {
  it('follows how far the visitor has got', () => {
    expect(builderAction(false, 'ready')).toBe('unavailable');
    expect(builderAction(true, 'signed-out')).toBe('login');
    expect(builderAction(true, 'needs-permission')).toBe('permission');
    expect(builderAction(true, 'ready')).toBe('find');
  });
});
