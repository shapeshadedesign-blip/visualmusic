/** Fixed text of the "Your music" panel. UK English, sentence case. */

export const PANEL_TITLE = 'Your music';

export const INTRO =
  'Add your listening history to see where your music sits on the map. The artists you play, and the genres they belong to, light up and the rest dims. Read in your browser. Nothing is uploaded.';

export const FILES_HINT = 'History files (.json or .csv), a .zip, or a .txt list. You can choose several at once, or drop them here.';
export const PASTE_HINT = 'One artist per line. Each line counts as one play. "Artist - song" lines work too.';

export const EXPORT_HEADING = 'Where to get your history';
export const EXPORT_STEPS: { service: string; text: string }[] = [
  { service: 'Spotify', text: 'Account, then Privacy, then Download your data. Tick extended streaming history and request it.' },
  { service: 'Apple Music', text: 'Go to privacy.apple.com and request a copy of your data, including your Apple Music activity.' },
  { service: 'Tidal', text: 'Tidal does not offer an export that we know of, so paste a list of artists instead.' },
];
export const EXPORT_WAIT = 'Exports can take days to arrive, and sometimes longer. Come back when you have the files.';

/** How the layer counts. Shown in the empty and the done states, because it changes how a genre's glow reads. */
export const COUNTING_HELP = [
  'An artist glows in proportion to its plays. A genre glows in proportion to the plays of your artists that are linked to it.',
  'Each genre counts those plays in full, so an artist in three genres adds its plays to all three and genre totals add up to more than your plays.',
  'Nothing is passed up to parent genres: a parent such as rock only glows through artists linked to it directly.',
  'Brightness and size grow with the square root of the plays, so one very heavy artist does not hide the rest.',
];

export const PRIVACY_LINE = 'Read in your browser. Nothing is uploaded.';

export const REMEMBER_LABEL = 'Remember on this device';
export const REMEMBER_HELP = 'Saves only your totals per artist in this browser (IndexedDB). No track names, no single plays. Untick it to remove them.';

/** The honest note on coverage; the artist count is the bundle's, rounded. */
export function mapCoverageNote(bundleArtists: number): string {
  const rounded = Math.round(bundleArtists / 100) * 100;
  return `The map has about ${rounded.toLocaleString('en-GB')} artists, so some of the long tail of your listening will not match. Names are matched exactly, plus a list of alternative names, so an unusual spelling may not match either.`;
}
