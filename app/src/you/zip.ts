import { LIMITS } from './limits';

export type ZipFailure = 'not-zip' | 'truncated' | 'unsupported' | 'too-large' | 'bomb';

/** A zip that cannot be read safely. The message is fixed text; it never quotes an entry name or content. */
export class ZipError extends Error {
  constructor(
    readonly reason: ZipFailure,
    message: string,
  ) {
    super(message);
    this.name = 'ZipError';
  }
}

export interface ZipEntry {
  /** The name with `/` separators. Safe: not absolute, no `..`, no drive letter, no NUL. */
  name: string;
  method: 0 | 8;
  compressedSize: number;
  /** Declared uncompressed size; the stream is checked against it as it is read. */
  size: number;
  localOffset: number;
}

export interface ZipListing {
  /** Entries that can be opened: safe name, stored or deflate, not encrypted. */
  entries: ZipEntry[];
  /** Entries that cannot be opened, with the reason; they are never read. */
  refused: { reason: 'unsafe-path' | 'encrypted' | 'method'; }[];
  directories: number;
  /** Where the central directory starts; entry data must end before it. */
  directoryOffset: number;
}

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;

const decoder = new TextDecoder('utf-8');

/** The name with `/` separators, or null when it could climb out of the archive or is not a plain relative path. */
export function safeEntryName(raw: string): string | null {
  if (raw === '' || raw.includes('\0')) return null;
  const name = raw.replace(/\\/g, '/');
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) return null;
  if (name.split('/').some((part) => part === '..')) return null;
  return name;
}

/** True for the start of a zip file ("PK" followed by a local header or an empty-archive end record). */
export async function looksLikeZip(blob: Blob): Promise<boolean> {
  if (blob.size < 4) return false;
  const b = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  return b[0] === 0x50 && b[1] === 0x4b && ((b[2] === 3 && b[3] === 4) || (b[2] === 5 && b[3] === 6));
}

/**
 * Reads the central directory only: no entry is decompressed here. ZIP64, split archives and archives whose
 * directory is cut off are refused.
 */
export async function listZip(blob: Blob): Promise<ZipListing> {
  const size = blob.size;
  if (size < 22) throw new ZipError('not-zip', 'This is not a zip file, or it is cut short.');
  // The end record is the last 22 bytes unless the archive has a comment; only then is a larger tail read.
  let tailLen = 22;
  let tail = new DataView(await blob.slice(size - tailLen).arrayBuffer());
  let at = tail.getUint32(0, true) === SIG_EOCD && tail.getUint16(20, true) === 0 ? 0 : -1;
  if (at < 0) {
    tailLen = Math.min(size, 22 + 0xffff);
    tail = new DataView(await blob.slice(size - tailLen).arrayBuffer());
    for (let p = tailLen - 22; p >= 0; p--) {
      if (tail.getUint32(p, true) === SIG_EOCD && p + 22 + tail.getUint16(p + 20, true) === tailLen) {
        at = p;
        break;
      }
    }
  }
  if (at < 0) throw new ZipError('truncated', 'The zip file is cut short: its end record is missing.');
  const disk = tail.getUint16(at + 4, true);
  const dirDisk = tail.getUint16(at + 6, true);
  const count = tail.getUint16(at + 10, true);
  const dirSize = tail.getUint32(at + 12, true);
  const dirOffset = tail.getUint32(at + 16, true);
  const zip64 = (at >= 20 && tail.getUint32(at - 20, true) === SIG_ZIP64_LOCATOR) || count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff;
  if (zip64) throw new ZipError('unsupported', 'This zip uses the ZIP64 format, which is not supported. Unzip it and add the history files directly.');
  if (disk !== 0 || dirDisk !== 0) throw new ZipError('unsupported', 'Split zip archives are not supported.');
  if (count > LIMITS.maxZipEntries || dirSize > LIMITS.maxZipDirectoryBytes) throw new ZipError('too-large', 'The zip lists too many entries.');
  if (dirOffset + dirSize > size - tailLen + at) throw new ZipError('truncated', 'The zip file is cut short: its directory is incomplete.');

  const dir = new DataView(await blob.slice(dirOffset, dirOffset + dirSize).arrayBuffer());
  const bytes = new Uint8Array(dir.buffer);
  const listing: ZipListing = { entries: [], refused: [], directories: 0, directoryOffset: dirOffset };
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > dir.byteLength || dir.getUint32(p, true) !== SIG_CENTRAL) throw new ZipError('truncated', 'The zip directory is damaged.');
    const flags = dir.getUint16(p + 8, true);
    const method = dir.getUint16(p + 10, true);
    const compressedSize = dir.getUint32(p + 20, true);
    const entrySize = dir.getUint32(p + 24, true);
    const nameLen = dir.getUint16(p + 28, true);
    const extraLen = dir.getUint16(p + 30, true);
    const commentLen = dir.getUint16(p + 32, true);
    const localOffset = dir.getUint32(p + 42, true);
    if (p + 46 + nameLen + extraLen + commentLen > dir.byteLength) throw new ZipError('truncated', 'The zip directory is damaged.');
    const rawName = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    const name = safeEntryName(rawName);
    if (name === null) listing.refused.push({ reason: 'unsafe-path' });
    else if (name.endsWith('/')) listing.directories++;
    else if ((flags & 0x41) !== 0) listing.refused.push({ reason: 'encrypted' });
    else if (method !== 0 && method !== 8) listing.refused.push({ reason: 'method' });
    else listing.entries.push({ name, method, compressedSize, size: entrySize, localOffset });
  }
  return listing;
}

/** True when a header (after the first 1 MB) claims an expansion beyond the limit, a zip bomb signature. */
export function isBomb(e: ZipEntry): boolean {
  return e.size > 1024 * 1024 && e.size / Math.max(e.compressedSize, 1) > LIMITS.maxExpansionRatio;
}

/** Throws unless the entry is within the size limits and not a bomb. Run before anything is read from it. */
export function checkEntrySize(e: ZipEntry): void {
  if (e.size > LIMITS.maxFileBytes) throw new ZipError('too-large', 'A file inside the zip is too large to read.');
  if (isBomb(e)) throw new ZipError('bomb', 'A file inside the zip claims to expand far beyond its size and was refused.');
}

/** Passes bytes through, failing as soon as more than `expected` arrive and again at the end if fewer did. */
function exactLength(expected: number): TransformStream<Uint8Array, Uint8Array> {
  let seen = 0;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      seen += chunk.byteLength;
      if (seen > expected) throw new ZipError('bomb', 'A file inside the zip is larger than its header says and was stopped.');
      controller.enqueue(chunk);
    },
    flush() {
      if (seen !== expected) throw new ZipError('truncated', 'A file inside the zip is shorter than its header says.');
    },
  });
}

/**
 * The decompressed bytes of one entry as a stream. The local header is checked against the directory, the
 * compressed data must lie inside the file and before the directory, and the output is held to the declared size.
 */
export async function openEntry(blob: Blob, listing: ZipListing, e: ZipEntry): Promise<ReadableStream<Uint8Array>> {
  checkEntrySize(e);
  if (e.localOffset + 30 > blob.size) throw new ZipError('truncated', 'The zip file is cut short.');
  const h = new DataView(await blob.slice(e.localOffset, e.localOffset + 30).arrayBuffer());
  if (h.getUint32(0, true) !== SIG_LOCAL) throw new ZipError('truncated', 'The zip entry header is damaged.');
  if ((h.getUint16(6, true) & 0x41) !== 0) throw new ZipError('unsupported', 'An encrypted zip entry was refused.');
  const start = e.localOffset + 30 + h.getUint16(26, true) + h.getUint16(28, true);
  const end = start + e.compressedSize;
  if (end > listing.directoryOffset || end > blob.size) throw new ZipError('truncated', 'The zip file is cut short: an entry runs past its end.');
  const raw = blob.slice(start, end).stream() as ReadableStream<Uint8Array>;
  if (e.method === 0) {
    if (e.compressedSize !== e.size) throw new ZipError('truncated', 'The zip entry sizes do not agree.');
    return raw.pipeThrough(exactLength(e.size));
  }
  if (typeof DecompressionStream === 'undefined') throw new ZipError('unsupported', 'This browser cannot read zip files. Unzip it and add the history files directly.');
  return raw.pipeThrough(new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>).pipeThrough(exactLength(e.size));
}
