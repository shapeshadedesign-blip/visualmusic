import type { Labels } from '../data/labels';
import { KIND_GENRE } from '../data/types';
import { foldText } from './text';

/**
 * Other ways of writing a genre, to the folded spelling the map uses (see normaliseGenre). Only entries whose
 * target exists in the bundle belong here; the test checks the table against the folded names it is given.
 */
export const GENRE_ALIASES: Readonly<Record<string, string>> = {
  rnb: 'rhythm and blues',
  'r and b': 'rhythm and blues',
  'rhythm n blues': 'rhythm and blues',
  dnb: 'drum and bass',
  'drum n bass': 'drum and bass',
  'drum n bass music': 'drum and bass',
  edm: 'electronic dance',
  electronica: 'electronic',
  rap: 'hip hop',
  hiphop: 'hip hop',
  'rock n roll': 'rock and roll',
  'rock roll': 'rock and roll',
  'prog rock': 'progressive rock',
  'alt rock': 'alternative rock',
  synthpop: 'synth pop',
  lofi: 'lo fi',
  kpop: 'k pop',
  jpop: 'j pop',
  garage: 'uk garage',
  'country and western': 'country',
  'jungle music': 'jungle',
  'afro beats': 'afrobeats',
};

/** The folded form of a genre name: folded text without a trailing "music" ("rock music" and "Rock" are one genre), then aliases applied. */
export function normaliseGenre(raw: string): string {
  const folded = foldText(raw).replace(/ music$/, '');
  // Own keys only: inherited names such as "constructor" or "__proto__" are genres a person could type, not aliases.
  return Object.hasOwn(GENRE_ALIASES, folded) ? (GENRE_ALIASES[folded] as string) : folded;
}

/** Genre nodes by normalised name. A name held by more than one genre maps to all of them, so callers can tell it is ambiguous. */
export function buildGenreIndex(labels: Labels, kind: ArrayLike<number>): Map<string, number[]> {
  const index = new Map<string, number[]>();
  const n = Math.min(labels.labels.length, kind.length);
  for (let i = 0; i < n; i++) {
    if (kind[i] !== KIND_GENRE) continue;
    const label = labels.labels[i];
    if (typeof label !== 'string') continue;
    const key = foldText(label).replace(/ music$/, '');
    if (key === '') continue;
    const at = index.get(key);
    if (at) at.push(i);
    else index.set(key, [i]);
  }
  return index;
}

/** The one genre node a name stands for, or null when none or several do. */
export function findGenre(index: Map<string, number[]>, name: string): number | null {
  const key = normaliseGenre(name);
  if (key === '') return null;
  const hit = index.get(key);
  return hit && hit.length === 1 ? (hit[0] as number) : null;
}
