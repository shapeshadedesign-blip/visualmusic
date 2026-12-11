import type { Manifest } from '../data/types';
import { h } from './dom';

const PRIVACY_POINTS = [
  'Opening an album asks the Cover Art Archive (coverartarchive.org, which hands over to archive.org) for its cover. Your browser contacts them directly, so they see your IP address. No referrer is sent.',
  'Open in your platform is a link. Nothing is contacted until you follow it, and it opens in a new tab.',
  'Play here loads the player from your chosen platform (Spotify, Apple Music, Tidal or YouTube Music) only after you press it. That provider sees your IP address and may set cookies. The player runs in a sandboxed frame.',
  'For Apple Music, when an album has a barcode but no Apple Music link in the data, Open or Play here asks Apple’s iTunes lookup (itunes.apple.com) for the album id, sending only the barcode. Preview audio from that service is not used.',
];

const YOU_POINTS = [
  'Reads: only what the history needs: the artist name, when a play happened and how long it lasted. A track name is used only to spot the same play in two overlapping files and is not kept. Other files in a zip (account details, payments, playlists) are never opened.',
  'Keeps in memory while the page is open: totals per artist that is on the map (plays, time listened, first and last play, plays per year) and the 20 names with most plays that are not on the map. Everything else is dropped as it is read.',
  'Does not keep: single plays, track names, the files themselves, or the list of names that are not on the map beyond this visit.',
  'Writes nothing to storage unless you tick Remember on this device. If you do, the totals per artist (without the list of names that did not match) are saved in this browser’s IndexedDB, in a database called music-visual-you. Unticking the box, or pressing Delete my data in the Controls panel or in the panel itself, removes them from memory and deletes that database. Clearing this site’s data in your browser settings does too.',
];

/** The "About and data" dialog: attribution text from the bundle, licences, and how the data is used. */
export function createAbout(manifest: Manifest, synthetic: boolean): { el: HTMLDialogElement; open(): void } {
  const dialog = h('dialog', { class: 'about', 'aria-labelledby': 'about-title' });
  const close = h('button', { type: 'button', class: 'icon-button', text: 'Close' });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  const c = manifest.counts;
  const licences = h(
    'ul', { class: 'licences' },
    h('li', { text: 'MusicBrainz core data: CC0' }),
    h('li', { text: 'Wikidata: CC0' }),
    h('li', { text: 'DBpedia and Wikipedia: CC BY-SA' }),
    h('li', { text: 'The merged graph is shared under CC BY-SA' }),
  );
  dialog.append(
    h('div', { class: 'panel-head' }, h('h2', { id: 'about-title', text: 'About and data' }), close),
    ...(synthetic ? [h('p', { class: 'warn', text: 'This view shows synthetic stress-test data, not the real bundle.' })] : []),
    h('p', { text: 'An interactive map of how genres descend from one another, how they cross over, and how artists connect to them, laid out by era.' }),
    h('h3', { text: 'Attribution' }),
    h('p', { class: 'attribution', text: manifest.attribution }),
    h('h3', { text: 'Licences' }),
    licences,
    h('p', { class: 'note', text: 'MusicBrainz tags and ratings are not included, as they are under a non-commercial licence.' }),
    h('h3', { text: 'Listening and privacy' }),
    h('p', { text: 'Nothing is requested from other sites until you click an album. Browsing the map, selecting genres and artists and reading album lists only use files served with this page.' }),
    h('ul', { class: 'licences' }, ...PRIVACY_POINTS.map((t) => h('li', { text: t }))),
    h('p', { class: 'note', text: 'Your platform choice is kept between visits in this browser’s local storage. While the tab is open, Apple lookups are also remembered in session storage so the same barcode is not asked twice; closing the tab clears them. Nothing else is written to storage unless you tick Remember on this device in Your music (see below). There is no server, no account and no analytics.' }),
    h('p', { class: 'note', text: 'Album lists come from MusicBrainz core data (CC0). Platform ids are used only to link out. Covers come from the Cover Art Archive.' }),
    h('h3', { text: 'Your music' }),
    h('p', { text: 'Your music lets you add a listening history (an export file or a pasted list) so the map shows your artists and genres. It is read in your browser. Nothing is uploaded and nothing from your files is sent anywhere.' }),
    h('ul', { class: 'licences' }, ...YOU_POINTS.map((t) => h('li', { text: t }))),
    h('h3', { text: 'This bundle' }),
    h('dl', { class: 'kv' },
      h('dt', { text: 'Nodes' }), h('dd', { text: `${c.nodes.toLocaleString('en-GB')} (${c.genres.toLocaleString('en-GB')} genres, ${c.artists.toLocaleString('en-GB')} artists)` }),
      h('dt', { text: 'Edges' }), h('dd', { text: c.edges.toLocaleString('en-GB') }),
    ),
    h('p', { class: 'note', text: 'Years are shown with how reliable they are: source-dated, artist-derived or inferred. Inferred years are drawn dimmer. Genres without a date appear at 1960, and artists without a date at their genre’s year.' }),
  );
  return { el: dialog, open: () => dialog.showModal() };
}
