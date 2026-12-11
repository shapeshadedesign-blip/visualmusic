// Dev helper for the scripts here: loads the app's TypeScript through Vite (no extra dependency) and the real bundle from disk.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

export const appRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const dataDir = join(appRoot, 'public', 'data');

const ab = (file) => {
  const b = readFileSync(file);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

/** `dir` points at another bundle (for example the staging bundle in spike/out/web_staging); the default is the live one. */
export async function withApp(fn, { dir = dataDir } = {}) {
  const server = await createServer({ root: appRoot, server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
  try {
    const load = (p) => server.ssrLoadModule(p);
    const { decodeBundle } = await load('/src/data/decode.ts');
    const { buildGraph } = await load('/src/data/graph.ts');
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    const graph = buildGraph(decodeBundle(manifest, ab(join(dir, 'nodes.bin')), ab(join(dir, 'edges.bin'))));
    const labels = JSON.parse(readFileSync(join(dir, 'labels.json'), 'utf8')).labels;
    return await fn({ load, graph, labels });
  } finally {
    await server.close();
  }
}
