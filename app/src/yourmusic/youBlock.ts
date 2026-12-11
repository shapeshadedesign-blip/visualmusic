import type { YouBlock } from '../ui/readout';
import { KIND_ARTIST } from '../data/types';
import type { YouIndex } from './youIndex';

/** The text of the "You" block in the selection panel. Pure; null means show nothing. */

const n = (v: number): string => v.toLocaleString('en-GB');

export function formatHours(hours: number): string {
  const tenths = Math.round(hours * 10) / 10;
  const value = tenths >= 10 ? n(Math.round(hours)) : tenths.toLocaleString('en-GB', { maximumFractionDigits: 1 });
  return `${value} ${tenths === 1 ? 'hour' : 'hours'}`;
}

export const GENRE_COUNTING_NOTE = 'Counted in full for every genre an artist is in, and not passed up to parent genres.';

export function youBlockFor(node: number, kind: number, index: YouIndex | null, nameOf: (i: number) => string | null): YouBlock | null {
  if (!index) return null;
  if (kind === KIND_ARTIST) {
    const a = index.artist(node);
    if (!a) return { rows: [], note: 'Not in your listening data.' };
    const rows: YouBlock['rows'] = [['Plays', n(a.plays)]];
    if (a.hours !== null) rows.push(['Time listened', formatHours(a.hours)]);
    if (a.firstYear !== null) rows.push(['First played', String(a.firstYear)]);
    if (a.lastYear !== null) rows.push(['Last played', String(a.lastYear)]);
    rows.push(['Rank among your artists', `${n(a.rank)} of ${n(a.of)}`]);
    return { rows };
  }
  const g = index.genre(node);
  if (!g) return { rows: [], note: 'None of your artists are linked to this genre.' };
  return {
    rows: [
      ['Plays through your artists', n(g.plays)],
      ['Your artists in it', n(g.artists)],
    ],
    artistsHeading: g.top.length === 1 ? 'Your top artist here' : `Your top ${g.top.length} artists here`,
    artists: g.top.map((t) => ({ node: t.node, name: nameOf(t.node) ?? `Artist ${t.node}`, value: `${n(t.plays)} plays` })),
    note: GENRE_COUNTING_NOTE,
  };
}
