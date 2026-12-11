import { FormatError } from './jsonStream';

/** The delimiter that appears most in the first line (outside quotes); comma when none does. */
export function sniffDelimiter(head: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (let i = 0; i < head.length; i++) {
    const ch = head[i] as string;
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && ch in counts) counts[ch] = (counts[ch] as number) + 1;
  }
  let best = ',';
  for (const d of [';', '\t']) if ((counts[d] as number) > (counts[best] as number)) best = d;
  return best;
}

/**
 * Incremental CSV reader: quoted fields with doubled quotes, delimiters and line breaks inside quotes,
 * LF, CRLF and CR line ends, a leading byte-order mark, and a delimiter sniffed from the first line.
 * Rows are handed to onRow as soon as they are complete; blank lines are skipped.
 */
export class CsvReader {
  private delimiter: number | null = null;
  private row: string[] = [];
  private field = '';
  private inQuotes = false;
  /** A quote was just closed; the next character decides between an escaped quote and the end of the field. */
  private quoteClosed = false;
  private sawCR = false;
  private first = true;

  constructor(
    private readonly onRow: (fields: string[]) => void,
    private readonly maxFieldChars: number,
  ) {}

  push(text: string): void {
    if (this.first) {
      if (text === '') return;
      this.first = false;
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      this.delimiter = sniffDelimiter(text.slice(0, 8192)).charCodeAt(0);
    }
    const n = text.length;
    const d = this.delimiter as number;
    let i = 0;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (this.sawCR) {
        this.sawCR = false;
        if (c === 10) {
          i++;
          continue;
        }
      }
      if (this.inQuotes) {
        const q = text.indexOf('"', i);
        if (q < 0) {
          this.field += text.slice(i);
          i = n;
        } else {
          this.field += text.slice(i, q);
          this.inQuotes = false;
          this.quoteClosed = true;
          i = q + 1;
        }
        this.checkField();
        continue;
      }
      if (this.quoteClosed) {
        this.quoteClosed = false;
        if (c === 34) {
          this.field += '"';
          this.inQuotes = true;
          i++;
          continue;
        }
      }
      if (c === 34 && this.field === '') {
        this.inQuotes = true;
        i++;
      } else if (c === d) {
        this.endField();
        i++;
      } else if (c === 10 || c === 13) {
        this.endRow();
        this.sawCR = c === 13;
        i++;
      } else {
        // A run of ordinary characters.
        let j = i + 1;
        while (j < n) {
          const x = text.charCodeAt(j);
          if (x === d || x === 10 || x === 13 || x === 34) break;
          j++;
        }
        this.field += text.slice(i, j);
        i = j;
        this.checkField();
      }
    }
  }

  /** Flushes a last row that has no line end. A quote left open means the file was cut off. */
  end(): void {
    if (this.inQuotes) throw new FormatError('a quoted CSV field was never closed');
    if (this.field !== '' || this.row.length > 0) this.endRow();
  }

  private checkField(): void {
    if (this.field.length > this.maxFieldChars) throw new FormatError('a CSV field is too large');
  }

  private endField(): void {
    this.row.push(this.field);
    this.field = '';
    this.quoteClosed = false;
  }

  private endRow(): void {
    this.quoteClosed = false;
    if (this.row.length === 0 && this.field === '') return;
    this.endField();
    const r = this.row;
    this.row = [];
    this.onRow(r);
  }
}

/** Splits text into lines as chunks arrive (LF, CRLF or CR), dropping a leading byte-order mark. */
export class LineReader {
  private carry = '';
  private first = true;
  private sawCR = false;

  constructor(
    private readonly onLine: (line: string) => void,
    private readonly maxLineChars: number,
  ) {}

  push(text: string): void {
    if (this.first && text !== '') {
      this.first = false;
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    }
    if (this.sawCR && text.startsWith('\n')) text = text.slice(1);
    if (text !== '') this.sawCR = text.endsWith('\r');
    const parts = (this.carry + text).split(/\r\n|\n|\r/);
    this.carry = parts.pop() as string;
    for (const p of parts) this.onLine(p);
    if (this.carry.length > this.maxLineChars * 4) this.carry = this.carry.slice(0, this.maxLineChars * 4);
  }

  end(): void {
    if (this.carry !== '') this.onLine(this.carry);
    this.carry = '';
  }
}

function key(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * Finds columns by header name, ignoring case, spaces and punctuation. For each wanted name, the first alias
 * present wins; the result holds the column index or -1.
 */
export function findColumns<K extends string>(header: readonly string[], wanted: Record<K, readonly string[]>): Record<K, number> {
  const keys = header.map(key);
  const out = {} as Record<K, number>;
  for (const name of Object.keys(wanted) as K[]) {
    let at = -1;
    for (const alias of wanted[name]) {
      at = keys.indexOf(key(alias));
      if (at >= 0) break;
    }
    out[name] = at;
  }
  return out;
}
