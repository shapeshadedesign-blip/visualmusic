import type { MatcherData } from './matcher';
import type { ImportErrorCode, ImportInput, ImportProgress, ImportStats, YouAggregate } from './types';

/** Messages between the page and the import worker. Cancelling is done by terminating the worker. */
export interface WorkerStart {
  type: 'start';
  inputs: ImportInput[];
  matcher: MatcherData;
}

export type WorkerReply =
  | { type: 'progress'; progress: ImportProgress }
  | { type: 'done'; aggregate: YouAggregate; stats: ImportStats }
  | { type: 'error'; code: ImportErrorCode; message: string };
