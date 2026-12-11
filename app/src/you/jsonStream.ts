/** Thrown for input that is not what the reader expects. The message is fixed text and never quotes the input. */
export class FormatError extends Error {}

/**
 * Splits a JSON array into its elements as text, a chunk at a time, so a 30 MB history file is never held whole.
 * It only tracks brackets and strings; each element is handed to onItem as text for the caller to parse and
 * then drop. The array must be the top-level value.
 */
export class JsonArrayReader {
  private state: 'start' | 'items' | 'done' = 'start';
  private depth = 0;
  private inString = false;
  private escaped = false;
  private carry = '';

  constructor(
    private readonly onItem: (json: string) => void,
    private readonly maxItemChars: number,
  ) {}

  /** True once the closing bracket of the array was seen. False means the file ended early (or never started). */
  get complete(): boolean {
    return this.state === 'done';
  }

  push(text: string): void {
    const n = text.length;
    let i = 0;
    if (this.state === 'start') {
      while (i < n && (text.charCodeAt(i) <= 32 || text.charCodeAt(i) === 0xfeff)) i++;
      if (i >= n) return;
      if (text.charCodeAt(i) !== 91) throw new FormatError('not a JSON array');
      this.state = 'items';
      i++;
    }
    if (this.state === 'done') return;
    let start = this.depth > 0 ? 0 : -1;
    for (; i < n; i++) {
      const c = text.charCodeAt(i);
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (c === 92) this.escaped = true;
        else if (c === 34) this.inString = false;
        continue;
      }
      if (c === 34) this.inString = true;
      else if (c === 123 || c === 91) {
        if (this.depth === 0) start = i;
        this.depth++;
      } else if (c === 125 || c === 93) {
        if (this.depth === 0) {
          if (c === 93) {
            this.state = 'done';
            return;
          }
          continue;
        }
        if (--this.depth === 0) {
          const item = this.carry + text.slice(start < 0 ? 0 : start, i + 1);
          this.carry = '';
          start = -1;
          this.onItem(item);
        }
      }
    }
    if (this.depth > 0) {
      this.carry += text.slice(start < 0 ? 0 : start);
      if (this.carry.length > this.maxItemChars) throw new FormatError('a JSON row is too large');
    }
  }
}
