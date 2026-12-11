import { describe, expect, it } from 'vitest';
import { bundleKeyOf } from '../you/matcher';
import { aggregate, artist, manifest } from './fixtures';
import { decideRestore } from './restore';

const key = bundleKeyOf(manifest);
const idle = { bundleKey: key, busy: false };

describe('stored-data restore rules', () => {
  it('restores totals built for this bundle, silently', () => {
    const agg = aggregate([artist(2, 5)]);
    expect(decideRestore({ status: 'ok', aggregate: agg, savedAt: 99 }, idle)).toEqual({ action: 'restore', aggregate: agg, savedAt: 99 });
  });
  it('does nothing for stale totals: the storage has dropped them and the visitor is not told', () => {
    expect(decideRestore({ status: 'stale' }, idle)).toEqual({ action: 'none' });
  });
  it('does nothing when nothing was stored', () => {
    expect(decideRestore({ status: 'none' }, idle)).toEqual({ action: 'none' });
  });
  it('hides the remember option when storage is unavailable', () => {
    expect(decideRestore({ status: 'unavailable' }, idle)).toEqual({ action: 'hide-remember' });
  });
  it('never replaces data the visitor loaded or an import in progress', () => {
    expect(decideRestore({ status: 'ok', aggregate: aggregate([artist(2, 5)]), savedAt: 1 }, { ...idle, busy: true })).toEqual({ action: 'none' });
  });
  it('refuses totals whose key differs from the map even if storage reported ok', () => {
    expect(decideRestore({ status: 'ok', aggregate: aggregate([artist(2, 5)], 'another-bundle'), savedAt: 1 }, idle)).toEqual({ action: 'none' });
  });
});
