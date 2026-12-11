/**
 * Giving playlist permission means a trip to Spotify and a reload, which would lose the selection. The node numbers of
 * the selection (not anything from Spotify) wait in sessionStorage for the trip and are removed as soon as they are read.
 */
export const RESUME_KEY = 'visual-music.builder-selection';
export const RESUME_TTL_MS = 10 * 60 * 1000;
const MAX_NODES = 50;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function saveSelection(store: Store | null, nodes: readonly number[], now: number): boolean {
  if (!store) return false;
  try {
    store.setItem(RESUME_KEY, JSON.stringify({ nodes: nodes.slice(0, MAX_NODES), savedAt: now }));
    return true;
  } catch {
    return false;
  }
}

/** The saved selection, if it is fresh and every entry is a node of this map; removed from storage either way. */
export function takeSelection(store: Store | null, now: number, nodeCount: number): number[] {
  if (!store) return [];
  let raw: string | null;
  try {
    raw = store.getItem(RESUME_KEY);
    if (raw !== null) store.removeItem(RESUME_KEY);
  } catch {
    return [];
  }
  if (raw === null) return [];
  try {
    const p = JSON.parse(raw) as { nodes?: unknown; savedAt?: unknown } | null;
    if (!p || !Array.isArray(p.nodes) || typeof p.savedAt !== 'number') return [];
    if (now - p.savedAt > RESUME_TTL_MS || p.savedAt > now + 60_000) return [];
    const nodes = p.nodes.filter((n): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < nodeCount);
    return [...new Set(nodes)].slice(0, MAX_NODES);
  } catch {
    return [];
  }
}
