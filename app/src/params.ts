export interface Params {
  debug: boolean;
  /** Synthetic node count, or null for the real bundle. */
  stress: number | null;
}

const MAX_STRESS = 500_000;

export function parseParams(search: string): Params {
  const q = new URLSearchParams(search);
  const raw = q.get('stress');
  let stress: number | null = null;
  if (raw !== null) {
    const n = Number.parseInt(raw === '' ? '100000' : raw, 10);
    if (Number.isFinite(n) && n >= 100) stress = Math.min(n, MAX_STRESS);
  }
  return { debug: q.has('debug'), stress };
}
