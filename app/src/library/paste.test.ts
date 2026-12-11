import { describe, expect, it } from 'vitest';
import { createPasteProvider, MAX_PASTE_CHARS, MAX_PASTED, parsePastedList } from './paste';

describe('parsePastedList', () => {
  it('reads one name per line, trimming spaces and skipping blank lines', () => {
    expect(parsePastedList('  Radiohead \n\n Björk\r\nSigur Rós\r').names).toEqual(['Radiohead', 'Björk', 'Sigur Rós']);
  });

  it('removes list numbers and bullets, but not digits that belong to a name', () => {
    expect(parsePastedList('1. Radiohead\n2) Björk\n- Mono\n* Sigur Rós\n• Boards of Canada\n10cc\n2 Unlimited\n12. 3 Doors Down').names).toEqual([
      'Radiohead', 'Björk', 'Mono', 'Sigur Rós', 'Boards of Canada', '10cc', '2 Unlimited', '3 Doors Down',
    ]);
  });

  it('keeps commas inside names when there are several lines', () => {
    expect(parsePastedList('Earth, Wind & Fire\nCrosby, Stills, Nash & Young').names).toEqual(['Earth, Wind & Fire', 'Crosby, Stills, Nash & Young']);
  });

  it('splits a single line on commas or semicolons', () => {
    expect(parsePastedList('Radiohead, Björk; Mono').names).toEqual(['Radiohead', 'Björk', 'Mono']);
  });

  it('removes control and direction characters, and cuts very long names', () => {
    const r = parsePastedList(`A\u0000B\n‮evil\n${'x'.repeat(500)}`);
    expect(r.names[0]).toBe('A B');
    expect(r.names[1]).toBe('evil');
    expect(r.names[2]).toHaveLength(200);
  });

  it('gives nothing for empty or whitespace text', () => {
    expect(parsePastedList('').names).toEqual([]);
    expect(parsePastedList(' \n \n').names).toEqual([]);
    expect(parsePastedList('1.\n-').names).toEqual([]);
  });

  it('stops at the entry limit and says it did', () => {
    const text = Array.from({ length: MAX_PASTED + 50 }, (_, i) => `Artist ${i}`).join('\n');
    const r = parsePastedList(text);
    expect(r.names).toHaveLength(MAX_PASTED);
    expect(r.truncated).toBe(true);
  });

  it('reads no more than the character limit', () => {
    const r = parsePastedList(`${'a\n'.repeat(MAX_PASTE_CHARS)}`);
    expect(r.truncated).toBe(true);
    expect(r.names.length).toBeLessThanOrEqual(MAX_PASTED);
  });
});

describe('paste provider', () => {
  it('makes an equal-weight snapshot from the paste source, with no ids', async () => {
    const snap = await createPasteProvider('Radiohead\nBjörk', () => 42).load();
    expect(snap).toEqual({
      source: 'paste',
      takenAt: 42,
      artists: [
        { name: 'Radiohead', mbid: null, weight: 1, origins: ['paste'] },
        { name: 'Björk', mbid: null, weight: 1, origins: ['paste'] },
      ],
    });
  });
});
