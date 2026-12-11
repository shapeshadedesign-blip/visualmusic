import type { LoadResult } from '../you/storage';
import type { YouAggregate } from '../you/types';

/** What to do with the result of the stored-data check made after the map has drawn. Pure. */

export type RestoreDecision =
  /** Use the stored totals as the loaded data, silently. */
  | { action: 'restore'; aggregate: YouAggregate; savedAt: number }
  /** Storage cannot be used here: hide the "Remember" option. */
  | { action: 'hide-remember' }
  /** Nothing to do. Stale totals were already dropped by the storage and are not mentioned. */
  | { action: 'none' };

export interface RestoreContext {
  /** The bundle the map was built from. */
  bundleKey: string;
  /** The visitor has data loaded or an import running: stored totals must not replace it. */
  busy: boolean;
}

export function decideRestore(result: LoadResult, ctx: RestoreContext): RestoreDecision {
  switch (result.status) {
    case 'unavailable':
      return { action: 'hide-remember' };
    case 'ok':
      // The storage already compares keys; checking again costs nothing and keeps node indices from being misread.
      return ctx.busy || result.aggregate.bundleKey !== ctx.bundleKey ? { action: 'none' } : { action: 'restore', aggregate: result.aggregate, savedAt: result.savedAt };
    case 'none':
    case 'stale':
      return { action: 'none' };
  }
}
