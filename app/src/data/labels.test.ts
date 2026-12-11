import { describe, expect, it } from 'vitest';
import { LabelStore, NameIndex } from './labels';

const names = ['pop music', 'rock music', 'Pop punk', 'jazz', 'Björk', 'K-pop', 'post-punk'];

describe('NameIndex', () => {
  const idx = new NameIndex(names);

  it('ranks names that start with the query before names that merely contain it', () => {
    expect(idx.search('pop', 5)).toEqual([0, 2, 5]);
  });

  it('ignores case and surrounding spaces', () => {
    expect(idx.search('  JAZZ ', 5)).toEqual([3]);
  });

  it('matches accented names as written', () => {
    expect(idx.search('bj', 5)).toEqual([4]);
  });

  it('returns nothing for an empty query or no match', () => {
    expect(idx.search('', 5)).toEqual([]);
    expect(idx.search('zzz', 5)).toEqual([]);
  });

  it('honours the limit and an acceptance filter', () => {
    expect(idx.search('p', 2)).toHaveLength(2);
    expect(idx.search('pop', 5, (i) => i !== 0)).toEqual([2, 5]);
  });
});

describe('LabelStore', () => {
  const ok = { ids: ['a'], mbids: [null], labels: ['Alpha'] };

  it('moves from idle through loading to ready and then answers names', async () => {
    const store = new LabelStore(() => Promise.resolve(ok));
    expect(store.state.status).toBe('idle');
    expect(store.name(0)).toBeNull();
    const p = store.load();
    expect(store.state.status).toBe('loading');
    await p;
    expect(store.state.status).toBe('ready');
    expect(store.name(0)).toBe('Alpha');
    expect(store.name(5)).toBeNull();
  });

  it('fetches only once, however often load is called', async () => {
    let calls = 0;
    const store = new LabelStore(() => {
      calls++;
      return Promise.resolve(ok);
    });
    await Promise.all([store.load(), store.load()]);
    await store.load();
    expect(calls).toBe(1);
  });

  it('reports a failure and can be retried', async () => {
    let fail = true;
    const store = new LabelStore(() => (fail ? Promise.reject(new Error('offline')) : Promise.resolve(ok)));
    await store.load();
    expect(store.state).toEqual({ status: 'failed', message: 'offline' });
    fail = false;
    await store.load();
    expect(store.state.status).toBe('ready');
  });
});
