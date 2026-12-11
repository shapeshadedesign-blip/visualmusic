/** Test support for the importer: synthetic zips, a matcher, an in-memory IndexedDB. Not imported by the app. */
import { KIND_ARTIST, KIND_GENRE, type Manifest } from '../data/types';
import { TEST_MANIFEST } from '../testing/fixtures';
import { buildMatcherData, type MatcherData } from './matcher';
import type { ImportInput } from './types';

export const text = (s: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>;

export function file(name: string, content: string): ImportInput {
  return { name, blob: new Blob([content]) };
}

/** A matcher over artist names (all of kind artist); `degree` decides collisions. */
export function matcherOf(entries: ReadonlyArray<string | [string, number]>): MatcherData {
  const names = entries.map((e) => (typeof e === 'string' ? e : e[0]));
  const degree = Uint16Array.from(entries.map((e) => (typeof e === 'string' ? 1 : e[1])));
  const kind = new Uint8Array(names.length).fill(KIND_ARTIST);
  const manifest: Manifest = { ...TEST_MANIFEST, counts: { ...TEST_MANIFEST.counts, nodes: names.length, artists: names.length }, files: [{ name: 'nodes.bin', bytes: 0, sha256: 'aaa', rows: names.length }] };
  return buildMatcherData({ manifest, nodes: { kind, degree } }, names);
}

export { KIND_ARTIST, KIND_GENRE };

function crc32(data: Uint8Array): number {
  let c = ~0;
  for (const b of data) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw');
  const w = cs.writable.getWriter();
  void w.write(data as Uint8Array<ArrayBuffer>);
  void w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

export interface ZipSpec {
  name: string;
  data: Uint8Array | string;
  method?: 'store' | 'deflate';
  /** Written to the headers instead of the real uncompressed size. */
  declaredSize?: number;
  /** Written to the headers instead of the real compressed size. */
  declaredCompressedSize?: number;
  flags?: number;
}

export interface BuiltZip {
  bytes: Uint8Array;
  /** Where each entry's compressed data lies in the archive. */
  ranges: Record<string, { start: number; end: number }>;
  directoryOffset: number;
}

/** A zip written by hand: local headers, data, central directory, end record (no ZIP64, no data descriptors). */
export async function buildZip(specs: readonly ZipSpec[]): Promise<BuiltZip> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  const ranges: BuiltZip['ranges'] = {};
  let offset = 0;
  const push = (b: Uint8Array): void => {
    parts.push(b);
    offset += b.length;
  };
  for (const s of specs) {
    const raw = typeof s.data === 'string' ? text(s.data) : s.data;
    const method = s.method === 'store' ? 0 : 8;
    const body = method === 0 ? raw : await deflateRaw(raw);
    const name = text(s.name);
    const flags = s.flags ?? 0;
    const csize = s.declaredCompressedSize ?? body.length;
    const usize = s.declaredSize ?? raw.length;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, flags, true);
    local.setUint16(8, method, true);
    local.setUint16(12, 0x21, true);
    local.setUint32(14, crc32(raw), true);
    local.setUint32(18, csize, true);
    local.setUint32(22, usize, true);
    local.setUint16(26, name.length, true);
    const localOffset = offset;
    push(new Uint8Array(local.buffer));
    push(name);
    ranges[s.name] = { start: offset, end: offset + body.length };
    push(body);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, flags, true);
    c.setUint16(10, method, true);
    c.setUint16(14, 0x21, true);
    c.setUint32(16, crc32(raw), true);
    c.setUint32(20, csize, true);
    c.setUint32(24, usize, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, localOffset, true);
    central.push(new Uint8Array(c.buffer), name);
  }
  const directoryOffset = offset;
  let dirSize = 0;
  for (const c of central) {
    push(c);
    dirSize += c.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, specs.length, true);
  end.setUint16(10, specs.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, directoryOffset, true);
  push(new Uint8Array(end.buffer));
  const bytes = new Uint8Array(offset);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  return { bytes, ranges, directoryOffset };
}

/** A Blob that records every byte range read from it, to prove that some entries are never touched. */
export function recordingBlob(bytes: Uint8Array): { blob: Blob; reads: Array<[number, number]> } {
  const inner = new Blob([bytes as Uint8Array<ArrayBuffer>]);
  const reads: Array<[number, number]> = [];
  const wrapper = {
    size: inner.size,
    slice(start = 0, end = inner.size): Blob {
      const s = start < 0 ? Math.max(inner.size + start, 0) : start;
      reads.push([s, Math.min(end, inner.size)]);
      return inner.slice(start, end);
    },
    stream: () => {
      reads.push([0, inner.size]);
      return inner.stream();
    },
    arrayBuffer: () => inner.arrayBuffer(),
  };
  return { blob: wrapper as unknown as Blob, reads };
}

/** A minimal in-memory stand-in for IndexedDB: only what the storage module uses. Values are cloned like the real thing. */
export function fakeIndexedDB(): IDBFactory & { has(name: string): boolean; peek(name: string, store: string, key: string): unknown } {
  const dbs = new Map<string, Map<string, Map<string, unknown>>>();
  const later = (fn: () => void): void => void setTimeout(fn, 0);
  function request<T>(run: () => T): IDBRequest<T> {
    const req = { result: undefined as T, error: null, onsuccess: null, onerror: null } as unknown as IDBRequest<T>;
    later(() => {
      (req as { result: T }).result = run();
      (req.onsuccess as (() => void) | null)?.();
    });
    return req;
  }
  const factory = {
    open(name: string): IDBOpenDBRequest {
      let aborted = false;
      const req = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, transaction: { abort: () => void (aborted = true) } } as unknown as IDBOpenDBRequest;
      later(() => {
        const fresh = !dbs.has(name);
        const stores = dbs.get(name) ?? new Map<string, Map<string, unknown>>();
        dbs.set(name, stores);
        const db = {
          createObjectStore: (s: string) => void stores.set(s, new Map()),
          close: () => undefined,
          transaction(store: string) {
            const data = stores.get(store);
            if (!data) throw new Error('no such store');
            const tx = { oncomplete: null, onerror: null, onabort: null, error: null } as unknown as IDBTransaction;
            const finish = (): void => later(() => (tx.oncomplete as (() => void) | null)?.());
            const os = {
              put: (value: unknown, key: string) => {
                const r = request(() => (data.set(key, structuredClone(value)), key));
                finish();
                return r;
              },
              get: (key: string) => {
                const r = request(() => structuredClone(data.get(key)));
                finish();
                return r;
              },
            };
            (tx as unknown as { objectStore: () => unknown }).objectStore = () => os;
            return tx;
          },
        };
        (req as { result: unknown }).result = db;
        if (fresh) (req.onupgradeneeded as (() => void) | null)?.();
        if (aborted) {
          // An aborted upgrade leaves no database behind, as in a browser.
          dbs.delete(name);
          (req as { error: unknown }).error = new Error('AbortError');
          (req.onerror as (() => void) | null)?.();
          return;
        }
        (req.onsuccess as (() => void) | null)?.();
      });
      return req;
    },
    deleteDatabase(name: string): IDBOpenDBRequest {
      const req = { result: undefined, error: null, onsuccess: null, onerror: null, onblocked: null } as unknown as IDBOpenDBRequest;
      later(() => {
        dbs.delete(name);
        (req.onsuccess as (() => void) | null)?.();
      });
      return req;
    },
    has: (name: string) => dbs.has(name),
    peek: (name: string, store: string, key: string) => dbs.get(name)?.get(store)?.get(key),
  };
  return factory as unknown as ReturnType<typeof fakeIndexedDB>;
}
