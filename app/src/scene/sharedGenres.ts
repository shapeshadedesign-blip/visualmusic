/** Genres next to the selection, for labelling. */
export interface SharedGenres {
  /** Genres in label order: linked to the most selected nodes first, then by index (most notable first). */
  order: number[];
  /** How many selected nodes each genre is linked to. */
  links: Map<number, number>;
}

/**
 * Counts, for every genre linked to the selection, how many selected nodes it is linked to (once per node, however many
 * edges join them). `keep` says whether a candidate is a genre that may be labelled. Members themselves are left out.
 */
export function rankSharedGenres(selection: readonly number[], neighbours: (node: number) => readonly number[], keep: (node: number) => boolean): SharedGenres {
  const members = new Set(selection);
  const links = new Map<number, number>();
  for (const node of members) {
    for (const i of new Set(neighbours(node))) {
      if (!members.has(i) && keep(i)) links.set(i, (links.get(i) ?? 0) + 1);
    }
  }
  const order = [...links.keys()].sort((a, b) => (links.get(b) as number) - (links.get(a) as number) || a - b);
  return { order, links };
}

/**
 * Remembers the last ranking and hands it back until the selection (by identity), the cut-off or the island switch
 * changes, so a label pass does not walk every neighbour of every selected node again.
 */
export class SharedGenreCache {
  private sel: readonly number[] | null = null;
  private cutoff = Number.NaN;
  private island = false;
  private value: SharedGenres | null = null;
  /** How many times the ranking was worked out, for tests. */
  computed = 0;

  get(selection: readonly number[], cutoff: number, hideIsland: boolean, compute: () => SharedGenres): SharedGenres {
    if (this.value === null || this.sel !== selection || this.cutoff !== cutoff || this.island !== hideIsland) {
      this.value = compute();
      this.sel = selection;
      this.cutoff = cutoff;
      this.island = hideIsland;
      this.computed++;
    }
    return this.value;
  }
}
