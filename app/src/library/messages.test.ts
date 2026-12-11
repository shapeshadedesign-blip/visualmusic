import { describe, expect, it } from 'vitest';
import { callbackMessage, configMessage, coverageDetails, coverageText, loadFailureMessage, loginStartMessage, type LoadFailureReason } from './messages';
import type { CallbackFailure } from './auth/callback';

const cov = (over: Partial<Parameters<typeof coverageText>[0]> = {}) => ({ total: 450, matched: 312, genres: 0, ambiguous: 0, unmatched: 138, unnamed: 0, ...over });

describe('coverage text', () => {
  it('reads like "312 of 450 artists on the map"', () => {
    expect(coverageText(cov())).toBe('312 of 450 artists on the map');
  });

  it('says "artist" for one and "entries" when genre names were read', () => {
    expect(coverageText(cov({ total: 1, matched: 1, unmatched: 0 }))).toBe('1 of 1 artist on the map');
    expect(coverageText(cov({ total: 10, matched: 5, genres: 2, unmatched: 3 }))).toBe('7 of 10 entries on the map');
  });

  it('formats large counts the British way', () => {
    expect(coverageText(cov({ total: 1500, matched: 1200, unmatched: 300 }))).toBe('1,200 of 1,500 artists on the map');
  });

  it('lists only the reasons that apply, with the right singular and plural', () => {
    expect(coverageDetails(cov({ unmatched: 0, matched: 450 }))).toEqual([]);
    expect(coverageDetails(cov({ ambiguous: 1, unmatched: 1, unnamed: 1, genres: 1 }))).toEqual([
      '1 entry was read as a genre name',
      '1 name fits more than one artist, so it was left out',
      '1 artist is not on the map',
      '1 entry has no name',
    ]);
    expect(coverageDetails(cov({ ambiguous: 3, unmatched: 4, unnamed: 2 }))).toEqual([
      '3 names fit more than one artist, so they were left out',
      '4 artists are not on the map',
      '2 entries have no name',
    ]);
  });
});

describe('messages', () => {
  const all: LoadFailureReason[] = ['names-unavailable', 'rate-limited', 'unauthorised', 'forbidden', 'network', 'bad-response', 'empty', 'signed-out'];
  const failures: CallbackFailure[] = ['tampered', 'state-mismatch', 'no-pending', 'expired', 'storage-blocked', 'provider-error', 'exchange-failed'];

  it('has plain text for every failure, in UK English with no em-dashes or ampersands', () => {
    const texts = [
      ...all.map((r) => loadFailureMessage(r).text),
      ...failures.map((r) => callbackMessage({ status: 'failed', reason: r })?.text ?? ''),
      callbackMessage({ status: 'denied' })?.text ?? '',
      loginStartMessage('storage-blocked').text,
      loginStartMessage('crypto').text,
      configMessage({ reason: 'no-client-id' }),
      configMessage({ reason: 'wrong-origin', open: 'http://127.0.0.1:5173/' }),
      configMessage({ reason: 'insecure-redirect' }),
    ];
    for (const t of texts) {
      expect(t.length).toBeGreaterThan(10);
      expect(t).not.toMatch(/—|–|&/);
      expect(t).toMatch(/^[A-Z]/);
    }
  });

  it('treats a cancelled login as information, not an error, and shows nothing for success', () => {
    expect(callbackMessage({ status: 'denied' })?.tone).toBe('info');
    expect(callbackMessage({ status: 'signed-in' })).toBeNull();
    expect(callbackMessage({ status: 'none' })).toBeNull();
  });

  it('tells the visitor how long to wait after a rate limit', () => {
    expect(loadFailureMessage('rate-limited', 7000).text).toContain('7 seconds');
    expect(loadFailureMessage('rate-limited', 600_000).text).toContain('10 minutes');
    expect(loadFailureMessage('rate-limited').text).toContain('30 seconds');
  });

  it('points to the address to open when the origin is wrong', () => {
    expect(configMessage({ reason: 'wrong-origin', open: 'http://127.0.0.1:5173/' })).toContain('http://127.0.0.1:5173/');
  });
});
