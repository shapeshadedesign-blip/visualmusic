import type { YouAggregate } from './types';

/** IndexedDB holds the totals only when the visitor opts in. Nothing else in this feature uses web storage. */
export const DB_NAME = 'music-visual-you';
const STORE = 'totals';
const KEY = 'current';

interface StoredRecord {
  bundleKey: string;
  savedAt: number;
  aggregate: YouAggregate;
}

export type LoadResult =
  | { status: 'none' }
  | { status: 'ok'; aggregate: YouAggregate; savedAt: number }
  /** Totals were found but belong to another bundle (or were unreadable); they have been deleted. */
  | { status: 'stale' }
  | { status: 'unavailable' };

export interface YouStorage {
  /** Stores the totals, without the unmatched-name list (that stays in memory). False when storage is blocked or full. */
  save(aggregate: YouAggregate): Promise<boolean>;
  /** The stored totals if they were built for this bundle; stale data is dropped on the spot. */
  load(bundleKey: string): Promise<LoadResult>;
  /** Deletes the whole database. */
  clear(): Promise<boolean>;
}

const wait = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });

function open(idb: IDBFactory): Promise<IDBDatabase> {
  const req = idb.open(DB_NAME, 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore(STORE);
  };
  return wait(req);
}

/** Opens the database only if it already exists. Looking must not create an empty database: nothing is written unless the visitor opts in. */
function openExisting(idb: IDBFactory): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, 1);
    let created = false;
    req.onupgradeneeded = () => {
      created = true;
      req.transaction?.abort();
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => (created ? resolve(null) : reject(req.error ?? new Error('IndexedDB request failed')));
  });
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function isAggregate(v: unknown): v is YouAggregate {
  const a = v as YouAggregate | null;
  return (
    typeof a === 'object' &&
    a !== null &&
    a.format === 'music-visual-you' &&
    a.version === 1 &&
    typeof a.bundleKey === 'string' &&
    Array.isArray(a.artists) &&
    a.artists.every((x) => Number.isInteger(x.node) && Number.isFinite(x.plays)) &&
    typeof a.summary === 'object' &&
    a.summary !== null
  );
}

/** `idb` is injectable so tests can use an in-memory stand-in; by default the browser's. */
export function createYouStorage(idb: () => IDBFactory | null = () => (typeof indexedDB === 'undefined' ? null : indexedDB)): YouStorage {
  const clear = (): Promise<boolean> => {
    const factory = idb();
    if (!factory) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      try {
        const req = factory.deleteDatabase(DB_NAME);
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
        req.onblocked = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  };
  return {
    async save(aggregate) {
      const factory = idb();
      if (!factory) return false;
      try {
        const db = await open(factory);
        try {
          const record: StoredRecord = {
            bundleKey: aggregate.bundleKey,
            savedAt: Date.now(),
            aggregate: { ...aggregate, summary: { ...aggregate.summary, topUnmatched: [] } },
          };
          const tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).put(record, KEY);
          await finished(tx);
          return true;
        } finally {
          db.close();
        }
      } catch {
        return false;
      }
    },

    async load(bundleKey) {
      const factory = idb();
      if (!factory) return { status: 'unavailable' };
      try {
        const db = await openExisting(factory);
        if (db === null) return { status: 'none' };
        let found: unknown;
        try {
          found = await wait(db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY));
        } finally {
          db.close();
        }
        if (found === undefined) return { status: 'none' };
        const rec = found as Partial<StoredRecord>;
        if (rec.bundleKey === bundleKey && isAggregate(rec.aggregate) && rec.aggregate.bundleKey === bundleKey) {
          return { status: 'ok', aggregate: rec.aggregate, savedAt: typeof rec.savedAt === 'number' ? rec.savedAt : 0 };
        }
        await clear();
        return { status: 'stale' };
      } catch {
        return { status: 'unavailable' };
      }
    },

    clear,
  };
}

export const youStorage: YouStorage = createYouStorage();
