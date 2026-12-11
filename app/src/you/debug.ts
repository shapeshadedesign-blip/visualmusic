import type { Graph } from '../data/graph';
import type { LabelStore } from '../data/labels';
import type { ImportJob, MatcherData, YouAggregate, ImportProgress } from './index';

/**
 * `window.__mv.you` under ?debug: drive the importer from the console. The importer code loads on first use.
 *   const r = await __mv.you.run(fileOrFilesOrText, (p) => console.log(p.bytes / p.bytesTotal));
 *   r.summary, r.stats; __mv.you.last (the aggregate); await __mv.you.weights(); __mv.you.cancel()
 */
export function createYouDebug(graph: Graph, names: LabelStore) {
  let matcher: MatcherData | null = null;
  let job: ImportJob | null = null;
  const api = {
    last: null as YouAggregate | null,
    async matcher(): Promise<MatcherData> {
      if (matcher) return matcher;
      await names.load();
      if (names.state.status !== 'ready') throw new Error('names are not available');
      matcher = (await import('./index')).createMatcherData(graph, names.state.labels.labels);
      return matcher;
    },
    async run(input: File | readonly File[] | string, onProgress?: (p: ImportProgress) => void) {
      const you = await import('./index');
      const options = { matcher: await api.matcher(), onProgress };
      job = typeof input === 'string' ? you.importPastedText(input, options) : you.importFiles(input instanceof File ? [input] : input, options);
      const current = job;
      api.last = await current.done;
      return { summary: api.last.summary, stats: current.stats };
    },
    cancel(): void {
      job?.cancel();
    },
    async weights() {
      if (!api.last) throw new Error('run an import first');
      return (await import('./index')).buildYouWeights(api.last, graph);
    },
    async save(): Promise<boolean> {
      if (!api.last) throw new Error('run an import first');
      return (await import('./index')).youStorage.save(api.last);
    },
    async load() {
      const y = await import('./index');
      return y.youStorage.load(y.bundleKeyOf(graph.manifest));
    },
    async clear(): Promise<boolean> {
      return (await import('./index')).youStorage.clear();
    },
  };
  return api;
}
