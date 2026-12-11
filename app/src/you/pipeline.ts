import { CsvReader, LineReader } from './csv';
import { FormatError, JsonArrayReader } from './jsonStream';
import { LIMITS } from './limits';
import { ArtistMatcher, type MatcherData } from './matcher';
import { readBasicRow, readExtendedRow, SPOTIFY_BASIC_NAME, SPOTIFY_EXTENDED_NAME } from './spotify';
import { readListLine, readTableRow, sniffTable, type TableSpec } from './table';
import { Tally } from './tally';
import { ImportError, type ImportInput, type ImportProgress, type ImportStats, type SourceType, type YouAggregate } from './types';
import { checkEntrySize, listZip, looksLikeZip, openEntry, ZipError } from './zip';

export interface PipelineHooks {
  onProgress?: (p: ImportProgress) => void;
  /** Checked between chunks; an aborted signal ends the import with a 'cancelled' error. */
  signal?: AbortSignal;
  /** Current JS heap size where the platform reports it; sampled with each progress event. */
  heapBytes?: () => number | null;
  now?: () => number;
}

type ItemKind = 'spotify-extended' | 'spotify-basic' | 'table' | 'list';

interface Item {
  kind: ItemKind;
  source: SourceType;
  /** Bytes to be read: the file size, or the declared size of an archive entry. */
  size: number;
  spec?: TableSpec;
  open(): Promise<ReadableStream<Uint8Array>>;
}

const APPLE_CSV_NAME = /play (?:activity|history daily tracks)[^/]*\.csv$/i;
const ARCHIVE_NAME = /\.(?:zip|gz|tgz|tar|7z|rar|bz2|xz)$/i;
const SNIFF_BYTES = 64 * 1024;

/** A name that can hold a pasted-style list: .txt, .text, or no extension at all. */
const isTextName = (name: string): boolean => /\.(?:txt|text)$/i.test(name) || !/\.[a-z0-9]{1,5}$/i.test(name);
const lastSegment = (name: string): string => name.slice(name.lastIndexOf('/') + 1);
const decode = (b: Uint8Array): string => new TextDecoder('utf-8').decode(b);

/** Reads up to SNIFF_BYTES of a stream and stops it; used to tell what a CSV is from its header row. */
async function head(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  try {
    while (n < SNIFF_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      n += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const all = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return decode(all);
}

function firstRow(text: string): string[] | null {
  let found: string[] | null = null;
  const r = new CsvReader((row) => (found ??= row), LIMITS.maxCsvFieldChars);
  try {
    r.push(text.includes('\n') || text.includes('\r') ? text.slice(0, text.search(/[\r\n]/) + 1) : text);
    if (!found) r.end();
  } catch {
    return null;
  }
  return found;
}

async function planCsv(name: string, open: () => Promise<ReadableStream<Uint8Array>>, size: number, asList: boolean, tally: Tally): Promise<Item | null> {
  const row = firstRow(await head(await open()));
  const sniff = row ? sniffTable(row) : ({ ok: false, reason: 'unknown' } as const);
  if (sniff.ok) return { kind: 'table', source: sniff.spec.source, size, spec: sniff.spec, open };
  if (sniff.reason === 'no-artist') {
    tally.warn('An Apple Music play log has no artist column, so it could not be matched. The "Play History Daily Tracks" file does.');
    return null;
  }
  if (asList && isTextName(name)) return { kind: 'list', source: 'paste', size, open };
  tally.warn('A CSV file has no artist column and was skipped.');
  return null;
}

async function plan(inputs: readonly ImportInput[], tally: Tally): Promise<Item[]> {
  const items: Item[] = [];
  let nested = 0;
  for (const input of inputs) {
    const base = lastSegment(input.name);
    const blob = input.blob;
    if (blob.size > LIMITS.maxTotalBytes) throw new ImportError('too-large', 'A file is larger than the size limit.');
    if (await looksLikeZip(blob)) {
      let listing;
      try {
        listing = await listZip(blob);
      } catch (e) {
        throw e instanceof ZipError ? new ImportError(e.reason === 'too-large' ? 'too-large' : e.reason === 'unsupported' ? 'unsupported' : 'bad-archive', e.message) : e;
      }
      tally.filesSkipped += listing.refused.length;
      if (listing.refused.length > 0) tally.warn('Some archive entries were refused (unsafe path, encryption or unsupported compression) and not read.');
      for (const e of listing.entries) {
        const entryBase = lastSegment(e.name);
        const open = () => openEntry(blob, listing, e);
        const known = SPOTIFY_EXTENDED_NAME.test(entryBase) || SPOTIFY_BASIC_NAME.test(entryBase) || APPLE_CSV_NAME.test(entryBase);
        if (!known) {
          if (ARCHIVE_NAME.test(entryBase)) nested++;
          tally.filesSkipped++;
          continue;
        }
        guardEntry(e);
        let item: Item | null;
        if (SPOTIFY_EXTENDED_NAME.test(entryBase)) item = { kind: 'spotify-extended', source: 'spotify-extended', size: e.size, open };
        else if (SPOTIFY_BASIC_NAME.test(entryBase)) item = { kind: 'spotify-basic', source: 'spotify-basic', size: e.size, open };
        else item = await planCsv(entryBase, open, e.size, false, tally);
        if (!item) {
          tally.filesSkipped++;
          continue;
        }
        items.push(item);
      }
      continue;
    }
    if (blob.size > LIMITS.maxFileBytes) throw new ImportError('too-large', 'A file is larger than the 300 MB limit.');
    const open = () => Promise.resolve(blob.stream() as ReadableStream<Uint8Array>);
    if (/\.json$/i.test(base)) {
      if (SPOTIFY_EXTENDED_NAME.test(base)) items.push({ kind: 'spotify-extended', source: 'spotify-extended', size: blob.size, open });
      else if (SPOTIFY_BASIC_NAME.test(base)) items.push({ kind: 'spotify-basic', source: 'spotify-basic', size: blob.size, open });
      else tally.filesSkipped++;
      continue;
    }
    const item = await planCsv(base, open, blob.size, true, tally);
    if (item) items.push(item);
    else tally.filesSkipped++;
  }
  // The two Apple files describe the same plays. Prefer the play log (it has times); fall back to the daily table.
  if (items.some((i) => i.spec?.kind === 'apple-activity') && items.some((i) => i.spec?.kind === 'apple-daily')) {
    tally.warn('Both Apple Music files were given; only the play log was read, because the daily table covers the same plays.');
    const kept = items.filter((i) => i.spec?.kind !== 'apple-daily');
    tally.filesSkipped += items.length - kept.length;
    items.splice(0, items.length, ...kept);
  }
  if (items.length === 0) {
    throw new ImportError('no-data', nested > 0 ? 'No history files were found. The archive contains another archive, which is not opened: unzip it first.' : 'No listening history was found in these files.');
  }
  if (items.length > LIMITS.maxFiles) throw new ImportError('too-large', 'Too many files.');
  if (items.reduce((s, i) => s + i.size, 0) > LIMITS.maxTotalBytes) throw new ImportError('too-large', 'The history files add up to more than the 600 MB limit.');
  return items;
}

function guardEntry(e: Parameters<typeof checkEntrySize>[0]): void {
  try {
    checkEntrySize(e);
  } catch (err) {
    if (err instanceof ZipError) throw new ImportError(err.reason === 'too-large' ? 'too-large' : 'bad-archive', err.message);
    throw err;
  }
}

interface Consumer {
  push(text: string): void;
  end(): void;
}

function consumerFor(item: Item, tally: Tally): Consumer {
  if (item.kind === 'spotify-extended' || item.kind === 'spotify-basic') {
    const read = item.kind === 'spotify-extended' ? readExtendedRow : readBasicRow;
    const rows = new JsonArrayReader((json) => {
      let value: unknown;
      try {
        value = JSON.parse(json);
      } catch {
        // The parser's own message can quote the row, so nothing of it is kept.
        tally.ignore('unreadable');
        return;
      }
      read(value, tally);
    }, LIMITS.maxJsonRowChars);
    return {
      push: (t) => rows.push(t),
      end: () => {
        if (!rows.complete) tally.warn('A history file ended early; the rows before the break were read.');
      },
    };
  }
  if (item.kind === 'table') {
    const spec = item.spec as TableSpec;
    let header = true;
    const csv = new CsvReader((row) => {
      if (header) header = false;
      else readTableRow(spec, row, tally);
    }, LIMITS.maxCsvFieldChars);
    return { push: (t) => csv.push(t), end: () => csv.end() };
  }
  const lines = new LineReader((line) => {
    if (line.length > LIMITS.maxLineChars) tally.ignore('unreadable');
    else readListLine(line, tally);
  }, LIMITS.maxLineChars);
  return { push: (t) => lines.push(t), end: () => lines.end() };
}

/** Reads the inputs once, in order, and returns only the totals. Safe to run in a worker or in a test. */
export async function runImport(inputs: readonly ImportInput[], matcherData: MatcherData, hooks: PipelineHooks = {}): Promise<{ aggregate: YouAggregate; stats: ImportStats }> {
  const now = hooks.now ?? (() => performance.now());
  const t0 = now();
  const tally = new Tally(new ArtistMatcher(matcherData));
  if (inputs.length > LIMITS.maxFiles) throw new ImportError('too-large', 'Too many files.');
  const items = await plan(inputs, tally);
  const bytesTotal = items.reduce((s, i) => s + i.size, 0);
  let bytes = 0;
  let peak: number | null = null;
  let lastEmit = -Infinity;
  const emit = (force: boolean): void => {
    const t = now();
    const heap = hooks.heapBytes?.() ?? null;
    if (heap !== null && (peak === null || heap > peak)) peak = heap;
    if (!hooks.onProgress || (!force && t - lastEmit < 80)) return;
    lastEmit = t;
    hooks.onProgress({ bytes, bytesTotal, files: tally.files, filesTotal: items.length, plays: tally.plays });
  };
  emit(true);

  for (const item of items) {
    tally.addSource(item.source);
    const consumer = consumerFor(item, tally);
    const decoder = new TextDecoder('utf-8');
    let fileBytes = 0;
    try {
      const reader = (await item.open()).getReader();
      try {
        for (;;) {
          if (hooks.signal?.aborted) throw new ImportError('cancelled', 'The import was cancelled.');
          const { done, value } = await reader.read();
          if (done) break;
          fileBytes += value.byteLength;
          bytes += value.byteLength;
          if (fileBytes > LIMITS.maxFileBytes || bytes > LIMITS.maxTotalBytes) throw new ImportError('too-large', 'The history is larger than the size limit.');
          consumer.push(decoder.decode(value, { stream: true }));
          emit(false);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      consumer.push(decoder.decode());
      consumer.end();
      tally.files++;
    } catch (e) {
      if (e instanceof ImportError) throw e;
      if (e instanceof FormatError) {
        tally.filesSkipped++;
        tally.warn('A file was not in the expected format and was skipped.');
      } else if (e instanceof ZipError) {
        throw new ImportError('bad-archive', e.message);
      } else if (e instanceof TypeError || (e instanceof DOMException && e.name === 'SyntaxError')) {
        throw new ImportError('bad-archive', 'A file inside the zip could not be decompressed.');
      } else {
        throw new ImportError('failed', 'A file could not be read.');
      }
    }
  }
  emit(true);
  const aggregate = tally.finish(matcherData.bundleKey);
  return { aggregate, stats: { elapsedMs: now() - t0, bytesRead: bytes, peakHeapBytes: peak } };
}
