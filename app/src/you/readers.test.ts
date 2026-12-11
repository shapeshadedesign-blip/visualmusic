import { describe, expect, it } from 'vitest';
import { CsvReader, findColumns, LineReader, sniffDelimiter } from './csv';
import { FormatError, JsonArrayReader } from './jsonStream';
import { hash53, parseTimestamp } from './time';

function csvRows(chunks: string[]): string[][] {
  const rows: string[][] = [];
  const r = new CsvReader((x) => rows.push(x), 1000);
  chunks.forEach((c) => r.push(c));
  r.end();
  return rows;
}

const CSV = '﻿Name,Note,Count\r\n"Earth, Wind & Fire","line one\nline two",3\r\n"She said ""hi""",x,\r\n\r\nlast,row,9';
const CSV_ROWS = [
  ['Name', 'Note', 'Count'],
  ['Earth, Wind & Fire', 'line one\nline two', '3'],
  ['She said "hi"', 'x', ''],
  ['last', 'row', '9'],
];

describe('CsvReader', () => {
  it('handles BOM, CRLF, quoted commas, embedded newlines, doubled quotes, blank lines and a missing final line end', () => {
    expect(csvRows([CSV])).toEqual(CSV_ROWS);
  });

  it('gives the same rows however the text is cut into chunks', () => {
    for (let size = 1; size <= 9; size++) {
      const chunks: string[] = [];
      for (let i = 0; i < CSV.length; i += size) chunks.push(CSV.slice(i, i + size));
      expect(csvRows(chunks), `chunk size ${size}`).toEqual(CSV_ROWS);
    }
  });

  it('reads a semicolon or tab separated file', () => {
    expect(csvRows(['a;b\n1;"x;y"\n'])).toEqual([['a', 'b'], ['1', 'x;y']]);
    expect(sniffDelimiter('a\tb\tc\n')).toBe('\t');
    expect(sniffDelimiter('"a,b,c";d\n')).toBe(';');
  });

  it('reads a lone CR as a line end', () => {
    expect(csvRows(['a,b\r1,2\r'])).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('rejects an unclosed quote at the end and an oversized field', () => {
    expect(() => csvRows(['a,"never closed'])).toThrow(FormatError);
    const r = new CsvReader(() => undefined, 10);
    expect(() => r.push('x'.repeat(50))).toThrow(FormatError);
  });
});

describe('findColumns', () => {
  it('matches header names ignoring case, spacing and punctuation, with aliases in order', () => {
    const cols = findColumns(['  TRACK description', 'date_played', 'PLAY-COUNT'], { d: ['Track Description'], t: ['Date Played'], c: ['Plays', 'Play Count'], none: ['Nope'] });
    expect(cols).toEqual({ d: 0, t: 1, c: 2, none: -1 });
  });
});

describe('LineReader', () => {
  it('splits LF, CRLF and CR, across chunk boundaries, and drops a BOM', () => {
    const lines: string[] = [];
    const r = new LineReader((l) => lines.push(l), 100);
    ['﻿one\r', '\ntwo\rth', 'ree\n', 'four'].forEach((c) => r.push(c));
    r.end();
    expect(lines).toEqual(['one', 'two', 'three', 'four']);
  });
});

describe('JsonArrayReader', () => {
  const doc = '﻿ [ {"a":"}{ ] \\" [","b":{"c":[1,2,{"d":"\\\\"}]}} ,\n {"a":2}, [3] ]  trailing';
  const expected = ['{"a":"}{ ] \\" [","b":{"c":[1,2,{"d":"\\\\"}]}}', '{"a":2}', '[3]'];

  function items(chunks: string[]): { out: string[]; complete: boolean } {
    const out: string[] = [];
    const r = new JsonArrayReader((x) => out.push(x), 1000);
    chunks.forEach((c) => r.push(c));
    return { out, complete: r.complete };
  }

  it('finds each element despite brackets, quotes and escapes inside strings', () => {
    expect(items([doc])).toEqual({ out: expected, complete: true });
  });

  it('gives the same elements however the text is cut into chunks', () => {
    for (let size = 1; size <= 13; size++) {
      const chunks: string[] = [];
      for (let i = 0; i < doc.length; i += size) chunks.push(doc.slice(i, i + size));
      expect(items(chunks), `chunk size ${size}`).toEqual({ out: expected, complete: true });
    }
  });

  it('says so when the array never closes, and still yields the complete elements before the cut', () => {
    expect(items(['[{"a":1},{"a":2},{"a":']).complete).toBe(false);
    expect(items(['[{"a":1},{"a":2},{"a":']).out).toEqual(['{"a":1}', '{"a":2}']);
  });

  it('refuses a top-level value that is not an array, and an oversized element', () => {
    expect(() => items(['{"username":"x"}'])).toThrow(FormatError);
    const r = new JsonArrayReader(() => undefined, 20);
    expect(() => r.push('[{"a":"' + 'x'.repeat(100))).toThrow(FormatError);
  });
});

describe('parseTimestamp', () => {
  it.each([
    ['2019-03-04T10:11:12Z', Date.UTC(2019, 2, 4, 10, 11, 12)],
    ['2019-03-04T10:11:12.250Z', Date.UTC(2019, 2, 4, 10, 11, 12, 250)],
    ['2019-03-04 10:11', Date.UTC(2019, 2, 4, 10, 11)],
    ['2019-03-04T12:11:12+02:00', Date.UTC(2019, 2, 4, 10, 11, 12)],
    ['2019-03-04T08:41:12-01:30', Date.UTC(2019, 2, 4, 10, 11, 12)],
    ['20190304', Date.UTC(2019, 2, 4)],
    ['1551694272', 1551694272000],
    ['1551694272000', 1551694272000],
    ['4 Mar 2019, 10:11', Date.UTC(2019, 2, 4, 10, 11)],
    ['14 June 2012', Date.UTC(2012, 5, 14)],
  ])('reads %s', (raw, ms) => {
    expect(parseTimestamp(raw)).toBe(ms);
  });

  it.each(['', 'yesterday', '2019-02-31', '2019-13-01', '0', '1970-01-01T00:00:00Z', '99999999999999'])('gives null for %j', (raw) => {
    expect(parseTimestamp(raw)).toBeNull();
  });
});

describe('hash53', () => {
  it('is stable and tells nearby keys apart', () => {
    expect(hash53('a')).toBe(hash53('a'));
    expect(hash53('2019-03-04T10:11:12Z|x|y')).not.toBe(hash53('2019-03-04T10:11:13Z|x|y'));
    expect(hash53('x')).toBeLessThan(2 ** 53);
  });
});
