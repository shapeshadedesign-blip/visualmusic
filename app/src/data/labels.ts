export interface Labels {
  ids: string[];
  mbids: (string | null)[];
  labels: string[];
}

export type LabelState = { status: 'idle' } | { status: 'loading' } | { status: 'ready'; labels: Labels } | { status: 'failed'; message: string };

/** Loads labels.json once, on demand. A failed load can be retried by calling load() again. */
export class LabelStore {
  state: LabelState = { status: 'idle' };
  private pending: Promise<void> | null = null;
  private listeners = new Set<() => void>();

  constructor(private readonly source: () => Promise<Labels>) {}

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  load(): Promise<void> {
    if (this.state.status === 'ready') return Promise.resolve();
    if (this.pending) return this.pending;
    this.setState({ status: 'loading' });
    this.pending = this.source().then(
      (labels) => this.setState({ status: 'ready', labels }),
      (err: unknown) => this.setState({ status: 'failed', message: err instanceof Error ? err.message : String(err) }),
    ).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  /** Name of node i, or null while labels are not available. */
  name(i: number): string | null {
    return this.state.status === 'ready' ? (this.state.labels.labels[i] ?? null) : null;
  }

  private setState(s: LabelState): void {
    this.state = s;
    this.listeners.forEach((fn) => fn());
  }
}

export async function fetchLabels(base: string): Promise<Labels> {
  const res = await fetch(`${base}labels.json`);
  if (!res.ok) throw new Error(`labels.json: HTTP ${res.status}`);
  return (await res.json()) as Labels;
}

/** Case-insensitive search: names starting with the query first, then names containing it; within each, bundle order (most notable first). */
export class NameIndex {
  private readonly lower: string[];
  constructor(labels: string[]) {
    this.lower = labels.map((s) => s.toLowerCase());
  }

  search(query: string, limit: number, accept: (i: number) => boolean = () => true): number[] {
    const q = query.trim().toLowerCase();
    if (q.length === 0) return [];
    const starts: number[] = [];
    const contains: number[] = [];
    for (let i = 0; i < this.lower.length && starts.length < limit; i++) {
      const at = (this.lower[i] as string).indexOf(q);
      if (at < 0 || !accept(i)) continue;
      if (at === 0) starts.push(i);
      else if (contains.length < limit) contains.push(i);
    }
    return starts.concat(contains).slice(0, limit);
  }
}
