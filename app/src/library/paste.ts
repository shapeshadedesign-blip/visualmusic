import { MAX_NAME_LENGTH } from './text';
import type { LibraryProvider, LibrarySnapshot } from './types';

/** Most entries read from a pasted list; the rest are ignored and the panel says so. */
export const MAX_PASTED = 2000;
/** Longest text read at all, in characters. */
export const MAX_PASTE_CHARS = 200_000;

export interface ParsedList {
  names: string[];
  /** True when the list was longer than MAX_PASTED or MAX_PASTE_CHARS and was cut. */
  truncated: boolean;
}

// A list marker: "1.", "12)", "-", "*", a bullet. Digits need punctuation after them, so "10cc" and "2 Unlimited" stay whole.
const MARKER = /^\s*(?:\d{1,4}\s*[.)](?:\s+|$)|[-*•·](?:\s+|$))/;

/**
 * Artist names from text a person pasted: one per line, with list numbers and bullets removed. Commas are not
 * separators when the text has several lines, because names contain them ("Earth, Wind and Fire"); a single line is
 * read as a comma or semicolon separated list. Control characters are dropped and long names are cut.
 */
export function parsePastedList(text: string): ParsedList {
  const clipped = text.length > MAX_PASTE_CHARS;
  const body = clipped ? text.slice(0, MAX_PASTE_CHARS) : text;
  // eslint-disable-next-line no-control-regex
  const clean = body.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F‪-‮⁦-⁩]/g, ' ');
  let lines = clean.split(/\r\n|\r|\n/).filter((l) => l.trim() !== '');
  if (lines.length === 1) lines = (lines[0] as string).split(/[;,]/);
  const names: string[] = [];
  let truncated = clipped;
  for (const line of lines) {
    const name = line.replace(MARKER, '').replace(/\s+/g, ' ').trim();
    if (name === '') continue;
    if (names.length >= MAX_PASTED) {
      truncated = true;
      break;
    }
    names.push(name.length > MAX_NAME_LENGTH ? name.slice(0, MAX_NAME_LENGTH) : name);
  }
  return { names, truncated };
}

/** A library made of names the visitor typed or pasted. Needs no login and no network. */
export function createPasteProvider(text: string, now: () => number = Date.now): LibraryProvider {
  return {
    id: 'paste',
    load(): Promise<LibrarySnapshot> {
      const { names } = parsePastedList(text);
      return Promise.resolve({
        source: 'paste',
        takenAt: now(),
        artists: names.map((name) => ({ name, mbid: null, weight: 1, origins: ['paste'] })),
      });
    },
  };
}
