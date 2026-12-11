import { LIMITS } from './limits';
import type { ArtistMatcher } from './matcher';
import { normaliseName } from './normalize';
import { hash53, utcYear } from './time';
import type { IgnoredPlays, SourceType, UnmatchedArtist, YouAggregate, YouArtist } from './types';

export interface PlayInput {
  artist: string;
  /** UTC milliseconds of the play, or null when the source has no usable date. */
  t: number | null;
  /** Listening time in milliseconds, or null when the source has none. */
  ms: number | null;
  /** Plays this row stands for (daily tables); default 1. */
  count?: number;
}

export type IgnoreReason = keyof IgnoredPlays;

/** What a parser may do with a row. Parsers see nothing else of the pipeline. */
export interface PlaySink {
  play(p: PlayInput): void;
  ignore(reason: IgnoreReason, n?: number): void;
  /** True when this key was seen before; otherwise remembers it (as a hash, never the text). */
  duplicate(key: string): boolean;
  /** True when the whole text is already a known bundle artist. */
  knows(name: string): boolean;
}

interface Acc {
  plays: number;
  ms: number;
  msKnown: boolean;
  first: number | null;
  last: number | null;
  years: Map<number, number>;
}

/** Accumulates plays into per-artist totals. Holds no row: only counters, years and the unmatched name counts. */
export class Tally implements PlaySink {
  private readonly acc = new Map<number, Acc>();
  private readonly unmatched = new Map<string, UnmatchedArtist>();
  private unmatchedCapped = false;
  private seen = new Set<number>();
  private readonly ambiguousNodes = new Set<number>();
  private readonly aliasNodes = new Set<number>();
  private readonly ignored: IgnoredPlays = { podcasts: 0, variousArtists: 0, emptyNames: 0, tooShort: 0, duplicates: 0, unreadable: 0 };
  private readonly sources = new Set<SourceType>();
  private playsMatched = 0;
  private playsUnmatched = 0;
  private ambiguousPlays = 0;
  private aliasPlays = 0;
  private first: number | null = null;
  private last: number | null = null;
  files = 0;
  filesSkipped = 0;
  readonly warnings: string[] = [];

  constructor(private readonly matcher: ArtistMatcher) {}

  get plays(): number {
    return this.playsMatched + this.playsUnmatched;
  }

  addSource(s: SourceType): void {
    this.sources.add(s);
  }

  warn(message: string): void {
    if (!this.warnings.includes(message)) this.warnings.push(message);
  }

  ignore(reason: IgnoreReason, n = 1): void {
    this.ignored[reason] += n;
  }

  duplicate(key: string): boolean {
    const h = hash53(key);
    if (this.seen.has(h)) {
      this.ignored.duplicates++;
      return true;
    }
    this.seen.add(h);
    return false;
  }

  knows(name: string): boolean {
    return this.matcher.match(name) !== null;
  }

  play(p: PlayInput): void {
    const key = normaliseName(p.artist);
    if (key === '') return this.ignore('emptyNames');
    if (key === 'various artists' || key === 'various') return this.ignore('variousArtists');
    const n = p.count ?? 1;
    const hit = this.matcher.lookupKey(key);
    if (!hit) {
      this.playsUnmatched += n;
      this.addUnmatched(key, p.artist, n);
      return;
    }
    this.playsMatched += n;
    if (hit.ambiguous) {
      this.ambiguousPlays += n;
      this.ambiguousNodes.add(hit.node);
    }
    if (hit.viaAlias) {
      this.aliasPlays += n;
      this.aliasNodes.add(hit.node);
    }
    let a = this.acc.get(hit.node);
    if (!a) this.acc.set(hit.node, (a = { plays: 0, ms: 0, msKnown: false, first: null, last: null, years: new Map() }));
    a.plays += n;
    if (p.ms !== null) {
      a.ms += p.ms;
      a.msKnown = true;
    }
    if (p.t !== null) {
      if (a.first === null || p.t < a.first) a.first = p.t;
      if (a.last === null || p.t > a.last) a.last = p.t;
      const y = utcYear(p.t);
      a.years.set(y, (a.years.get(y) ?? 0) + n);
      if (this.first === null || p.t < this.first) this.first = p.t;
      if (this.last === null || p.t > this.last) this.last = p.t;
    }
  }

  private addUnmatched(key: string, display: string, n: number): void {
    const u = this.unmatched.get(key);
    if (u) u.plays += n;
    else if (this.unmatched.size < LIMITS.maxUnmatchedNames) this.unmatched.set(key, { name: display.trim().slice(0, LIMITS.maxNameChars), plays: n });
    else this.unmatchedCapped = true;
  }

  /** Builds the result and drops the de-duplication keys. */
  finish(bundleKey: string): YouAggregate {
    this.seen = new Set();
    const artists: YouArtist[] = [];
    for (const [node, a] of this.acc) {
      artists.push({
        node,
        plays: a.plays,
        minutes: a.msKnown ? Math.round(a.ms / 600) / 100 : null,
        firstMs: a.first,
        lastMs: a.last,
        years: Object.fromEntries([...a.years].sort((x, y) => x[0] - y[0])),
      });
    }
    artists.sort((x, y) => y.plays - x.plays || x.node - y.node);
    const topUnmatched = [...this.unmatched.values()]
      .sort((x, y) => y.plays - x.plays || (x.name < y.name ? -1 : 1))
      .slice(0, LIMITS.topUnmatched)
      .map((u) => ({ ...u }));
    return {
      format: 'music-visual-you',
      version: 1,
      bundleKey,
      artists,
      summary: {
        sources: [...this.sources].sort(),
        files: this.files,
        filesSkipped: this.filesSkipped,
        plays: this.plays,
        playsMatched: this.playsMatched,
        playsUnmatched: this.playsUnmatched,
        ignored: { ...this.ignored },
        artistsMatched: artists.length,
        artistsUnmatched: this.unmatched.size,
        artistsUnmatchedCapped: this.unmatchedCapped,
        ambiguousArtists: this.ambiguousNodes.size,
        ambiguousPlays: this.ambiguousPlays,
        playsViaAlias: this.aliasPlays,
        artistsViaAlias: this.aliasNodes.size,
        range: this.first !== null && this.last !== null ? { firstMs: this.first, lastMs: this.last } : null,
        topUnmatched,
        warnings: [...this.warnings],
      },
    };
  }
}
