import { runImport } from './pipeline';
import type { WorkerReply, WorkerStart } from './protocol';
import { ImportError } from './types';

/** Runs one import per worker. Nothing from the files is logged or posted except the totals. */
function reply(message: WorkerReply): void {
  self.postMessage(message);
}

const heapBytes = (): number | null => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;

self.onmessage = (event: MessageEvent<WorkerStart>) => {
  const msg = event.data;
  if (msg.type !== 'start') return;
  runImport(msg.inputs, msg.matcher, { onProgress: (progress) => reply({ type: 'progress', progress }), heapBytes }).then(
    ({ aggregate, stats }) => reply({ type: 'done', aggregate, stats }),
    (err: unknown) => {
      // Only the fixed messages of ImportError are passed on; any other error may carry file text.
      if (err instanceof ImportError) reply({ type: 'error', code: err.code, message: err.message });
      else reply({ type: 'error', code: 'failed', message: 'The import failed unexpectedly.' });
    },
  );
};
