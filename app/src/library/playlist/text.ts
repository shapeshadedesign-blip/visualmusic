import { cleanPlaylistName } from './name';
import type { PlanReason } from './planner';

/** "Visual Music: rock, jazz and punk rock". Long lists are shortened to three names and a count, and the whole is capped for Spotify. */
export function suggestName(names: readonly string[]): string {
  const clean = names.map((n) => n.trim()).filter((n) => n !== '');
  let list: string;
  if (clean.length === 0) list = 'a selection';
  else if (clean.length === 1) list = clean[0] as string;
  else if (clean.length <= 3) list = `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1] as string}`;
  else list = `${clean.slice(0, 3).join(', ')} and ${clean.length - 3} more`;
  return cleanPlaylistName(`Visual Music: ${list}`) ?? 'Visual Music';
}

const REASON: Record<PlanReason, string> = {
  selected: 'selected artist',
  influence: 'influence',
  'start-here': 'start here',
  genre: 'in the genre',
};

export function reasonLabel(reason: PlanReason): string {
  return REASON[reason];
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
}

/** The line above the confirmation: how many tracks, from how many albums, and what was left out. */
export function confirmationText(found: { uris: readonly unknown[]; albums: number; missing: number }): string {
  const base = `${plural(found.uris.length, 'track', 'tracks')} from ${plural(found.albums, 'album', 'albums')}`;
  return found.missing > 0 ? `${base}. ${plural(found.missing, 'album', 'albums')} had no tracks Spotify would list, so ${found.missing === 1 ? 'it was' : 'they were'} left out.` : `${base}.`;
}

export type BuilderAction = 'unavailable' | 'login' | 'permission' | 'find';

/** What the main button of the playlist panel does, from the login settings and how far the visitor has got. */
export function builderAction(configured: boolean, access: 'signed-out' | 'needs-permission' | 'ready'): BuilderAction {
  if (!configured) return 'unavailable';
  if (access === 'signed-out') return 'login';
  return access === 'needs-permission' ? 'permission' : 'find';
}
