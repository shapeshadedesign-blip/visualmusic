import type { Manifest } from '../data/types';
import { AlbumFormatError, artistSlots, decodeAlbums, type AlbumData } from './albumData';
import { checkDataKey, checkFingerprint, checkNodeOrder, readAlbumsManifest, type AlbumsManifest } from './fingerprint';

export type AlbumsLoad =
  | { status: 'ready'; data: AlbumData; manifest: AlbumsManifest }
  /** The album data was built for a different bundle (or is not usable): listening is hidden. */
  | { status: 'mismatch'; reason: string }
  | { status: 'failed'; message: string };

async function getJson(fetcher: typeof fetch, url: string): Promise<unknown> {
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

/**
 * Reads the small albums manifest first and compares its fingerprint with the bundle; only when they agree
 * is the large albums file fetched. A mismatch is not a transient failure, so it is reported separately.
 */
export async function loadAlbums(base: string, bundle: Manifest, fetcher: typeof fetch = fetch): Promise<AlbumsLoad> {
  try {
    const m = readAlbumsManifest(await getJson(fetcher, `${base}albums/albums.manifest.json`));
    if (!m.ok) return { status: 'mismatch', reason: m.reason };
    const fp = checkFingerprint(m.manifest, bundle);
    if (!fp.ok) return { status: 'mismatch', reason: fp.reason };
    const raw = await getJson(fetcher, `${base}albums/albums.json`);
    const key = checkDataKey(m.manifest, (raw as { bundleKey?: unknown } | null)?.bundleKey);
    if (!key.ok) return { status: 'mismatch', reason: key.reason };
    const data = decodeAlbums(raw);
    const order = checkNodeOrder(m.manifest, { artistFirstNode: data.artistFirstNode, artistSlots: artistSlots(data) }, bundle.counts.nodes);
    if (!order.ok) return { status: 'mismatch', reason: order.reason };
    return { status: 'ready', data, manifest: m.manifest };
  } catch (err) {
    if (err instanceof AlbumFormatError) return { status: 'mismatch', reason: err.message };
    return { status: 'failed', message: err instanceof Error ? err.message : String(err) };
  }
}
