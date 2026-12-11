import { decodeBundle } from './decode';
import type { Manifest, RawBundle } from './types';

export type LoadProgress = (message: string) => void;

async function getOk(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

export async function loadManifest(base: string): Promise<Manifest> {
  const manifest = (await (await getOk(`${base}manifest.json`)).json()) as Manifest;
  if (manifest.format !== 'music-visual-bundle' || manifest.formatVersion !== 1) {
    throw new Error(`Unsupported bundle format ${manifest.format} v${manifest.formatVersion}`);
  }
  return manifest;
}

/** Fetches the manifest and both binary files; columns become typed-array views over the fetched buffers. */
export async function loadBundle(base: string, progress: LoadProgress): Promise<RawBundle> {
  progress('Reading manifest');
  const manifest = await loadManifest(base);
  progress('Reading nodes and edges');
  const [nodesBuf, edgesBuf] = await Promise.all([
    getOk(`${base}nodes.bin`).then((r) => r.arrayBuffer()),
    getOk(`${base}edges.bin`).then((r) => r.arrayBuffer()),
  ]);
  return decodeBundle(manifest, nodesBuf, edgesBuf);
}
