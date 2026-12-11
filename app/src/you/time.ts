const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MIN_YEAR = 1990;
const MAX_YEAR = 2100;

function utc(y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0): number | null {
  if (y < MIN_YEAR || y > MAX_YEAR || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null;
  const t = Date.UTC(y, mo - 1, d, h, mi, s, ms);
  // Reject 31 February and friends: Date.UTC rolls them into the next month.
  return new Date(t).getUTCDate() === d ? t : null;
}

/**
 * UTC milliseconds from the timestamp shapes the supported sources use, or null when the text is not one of them
 * (or lies outside 1990 to 2100, which is noise such as an epoch of 0). A time with no zone is read as UTC.
 * Shapes: ISO 8601 ("2019-03-04T10:11:12Z", "2019-03-04 10:11"), "20190304", epoch seconds or milliseconds,
 * and "4 Mar 2019, 10:11" (as written by common Last.fm exporters).
 */
export function parseTimestamp(raw: string): number | null {
  const s = raw.trim();
  if (s === '') return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
  if (m) {
    const ms = m[7] ? Math.round(Number(`0.${m[7]}`) * 1000) : 0;
    const t = utc(+(m[1] as string), +(m[2] as string), +(m[3] as string), +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), ms);
    if (t === null) return null;
    const zone = m[8];
    if (!zone || zone.toUpperCase() === 'Z') return t;
    const sign = zone.startsWith('-') ? -1 : 1;
    const digits = zone.slice(1).replace(':', '');
    return t - sign * (+digits.slice(0, 2) * 60 + +digits.slice(2, 4)) * 60_000;
  }
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return utc(+(m[1] as string), +(m[2] as string), +(m[3] as string));
  if (/^\d{9,10}$/.test(s)) return inRange(Number(s) * 1000);
  if (/^\d{12,13}$/.test(s)) return inRange(Number(s));
  m = /^(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})(?:,?\s+(\d{1,2}):(\d{2}))?$/.exec(s);
  if (m) {
    const mo = MONTHS.indexOf((m[2] as string).slice(0, 3).toLowerCase()) + 1;
    return mo === 0 ? null : utc(+(m[3] as string), mo, +(m[1] as string), +(m[4] ?? 0), +(m[5] ?? 0));
  }
  return null;
}

function inRange(ms: number): number | null {
  const y = new Date(ms).getUTCFullYear();
  return y >= MIN_YEAR && y <= MAX_YEAR ? ms : null;
}

export function utcYear(ms: number): number {
  return new Date(ms).getUTCFullYear();
}

/** A 53-bit string hash (cyrb53), used only for in-memory de-duplication keys. */
export function hash53(str: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
