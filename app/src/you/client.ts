import { LIMITS } from './limits';
import type { MatcherData } from './matcher';
import type { WorkerReply, WorkerStart } from './protocol';
import { ImportError, type ImportInput, type ImportProgress, type ImportStats, type YouAggregate } from './types';

export interface ImportOptions {
  matcher: MatcherData;
  onProgress?: (p: ImportProgress) => void;
  /** Aborting is the same as calling cancel(). */
  signal?: AbortSignal;
}

export interface ImportJob {
  /** Resolves with the totals, or rejects with an ImportError (code 'cancelled' after cancel()). */
  done: Promise<YouAggregate>;
  /** Stops the worker at once and drops everything it held. */
  cancel(): void;
  /** Timing and memory of the finished import; null until it is done. */
  readonly stats: ImportStats | null;
}

function start(inputs: ImportInput[], options: ImportOptions): ImportJob {
  let worker: Worker | null = null;
  let stats: ImportStats | null = null;
  let finish: (e: ImportError | null, a?: YouAggregate) => void = () => undefined;
  const done = new Promise<YouAggregate>((resolve, reject) => {
    finish = (e, a) => {
      worker?.terminate();
      worker = null;
      options.signal?.removeEventListener('abort', onAbort);
      if (e) reject(e);
      else resolve(a as YouAggregate);
    };
  });
  const onAbort = (): void => finish(new ImportError('cancelled', 'The import was cancelled.'));

  if (options.signal?.aborted) onAbort();
  else {
    try {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    } catch {
      finish(new ImportError('unsupported', 'This browser cannot run the importer.'));
    }
  }
  if (worker) {
    options.signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (ev: MessageEvent<WorkerReply>) => {
      const m = ev.data;
      if (m.type === 'progress') options.onProgress?.(m.progress);
      else if (m.type === 'done') {
        stats = m.stats;
        finish(null, m.aggregate);
      } else finish(new ImportError(m.code, m.message));
    };
    worker.onerror = (ev) => {
      ev.preventDefault();
      finish(new ImportError('failed', 'The importer could not start.'));
    };
    const msg: WorkerStart = { type: 'start', inputs, matcher: options.matcher };
    worker.postMessage(msg);
  }
  return {
    done,
    cancel: onAbort,
    get stats() {
      return stats;
    },
  };
}

/** Reads the chosen files (history JSON or CSV, a zip, or a text list) in a worker and resolves with the totals. */
export function importFiles(files: readonly File[], options: ImportOptions): ImportJob {
  return start(
    files.map((f) => ({ name: f.name, blob: f })),
    options,
  );
}

/** One artist per line, or "Artist - something" lines, or CSV text with an artist column. Each line is one play. */
export function importPastedText(text: string, options: ImportOptions): ImportJob {
  if (text.length > LIMITS.maxPasteChars) {
    return { done: Promise.reject(new ImportError('too-large', 'The pasted text is longer than 5 million characters.')), cancel: () => undefined, stats: null };
  }
  return start([{ name: 'pasted.txt', blob: new Blob([text], { type: 'text/plain' }) }], options);
}
