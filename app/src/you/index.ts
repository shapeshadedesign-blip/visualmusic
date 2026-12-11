/**
 * "Your own layer": import a listening history in the browser, match its artists to the map, keep only totals.
 *
 * Usage (everything here runs on the visitor's device; nothing is uploaded):
 *
 *   const you = await import('./you');                       // lazy: the worker is a separate chunk
 *   const primary = you.createMatcherData(graph, names);     // names = labels.json `labels` (node order)
 *   const aliases = await you.loadAliases(base, graph.manifest);   // same-site aliases.json, checked; at import start only
 *   const { matcher } = you.applyAliases(primary, aliases);  // falls back to primary names when they did not load
 *   const job = you.importFiles(files, { matcher, onProgress });   // or importPastedText(text, { matcher })
 *   const aggregate = await job.done;                        // job.cancel() stops it; rejects with ImportError
 *   aggregate.summary                                        // plays, matched and unmatched artists, date range, ...
 *   const w = you.buildYouWeights(aggregate, graph);         // w.node[i] for every node; w.genres sorted
 *   await you.youStorage.save(aggregate);                    // opt-in only; load(bundleKeyOf(manifest)); clear()
 *
 * Privacy: only whitelisted fields are read, rows are dropped as they are read, and the result holds totals per
 * matched artist (plays, minutes, first and last play, plays per year), never a track name or a single play's time.
 */
export { importFiles, importPastedText, type ImportJob, type ImportOptions } from './client';
export { buildMatcherData as createMatcherData, bundleKeyOf, withAliases, type MatcherData } from './matcher';
export { applyAliases, loadAliases, type AliasLoad, type AliasTable } from './aliases';
export { buildYouWeights, type GenreWeight, type YouWeights } from './weights';
export { createYouStorage, youStorage, type LoadResult, type YouStorage } from './storage';
export { ImportError } from './types';
export type { ImportErrorCode, ImportProgress, ImportStats, SourceType, UnmatchedArtist, YouAggregate, YouArtist, YouSummary } from './types';
export { LIMITS } from './limits';
