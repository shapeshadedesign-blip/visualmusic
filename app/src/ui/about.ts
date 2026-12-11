import type { Manifest } from '../data/types';
import { h } from './dom';

const PRIVACY_POINTS = [
  'Opening an album asks the Cover Art Archive (coverartarchive.org, which hands over to archive.org) for its cover. Selecting a genre does the same for the covers of its ten top albums, which are shown on the map; the Covers on the map button in the selection panel turns that off. Your browser contacts them directly, so they see your IP address. No referrer is sent.',
  'Open in your platform is a link. Nothing is contacted until you follow it, and it opens in a new tab.',
  'Play here loads the player from your chosen platform (Spotify, Apple Music, Tidal or YouTube Music) only after you press it. That provider sees your IP address and may set cookies. The player runs in a sandboxed frame.',
  'Your library is optional. Pasting a list of artists needs no login and sends nothing anywhere: the names are matched to the map in this page. Logging in with Spotify happens only when you press the button. It sends you to accounts.spotify.com, and then this page reads your top artists and recent plays from api.spotify.com, and nothing else. Access is read-only unless you choose to make a playlist: that is a separate step, it asks Spotify for permission to create playlists on your account, and nothing is created until you confirm the name and whether it is public or private. There is no server, and the login keeps no secret.',
  'For Apple Music, when an album has a barcode but no Apple Music link in the data, Open or Play here asks Apple’s iTunes lookup (itunes.apple.com) for the album id, sending only the barcode. Preview audio from that service is not used.',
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
    h('p', { text: 'Nothing is requested from other sites until you click an album or press Log in with Spotify. Browsing the map, selecting genres and artists and reading album lists only use files served with this page.' }),
    h('ul', { class: 'licences' }, ...PRIVACY_POINTS.map((t) => h('li', { text: t }))),
    h('p', { class: 'note', text: 'The only thing kept between visits is your platform choice, in this browser’s local storage. While the tab is open, Apple lookups are also remembered in session storage so the same barcode is not asked twice; closing the tab clears them. There is no server, no account of ours and no analytics.' }),
    h('p', { class: 'note', text: 'Your library is never stored. Spotify tokens and the artists read from Spotify or pasted by you live in this page’s memory only, so reloading or closing the tab forgets them. The things that cross the login redirect are a one-time random code and check value and, if you asked for playlist permission, the numbers of the nodes you had selected, all in session storage and removed when you return or when the tab closes. Spotify’s terms do not allow keeping its data or using it to train models, and this page does neither. Log out here, and remove the app in the apps page of your Spotify account, to end access.' }),
    h('p', { class: 'note', text: 'Album lists come from MusicBrainz core data (CC0). Platform ids are used only to link out. Covers come from the Cover Art Archive.' }),
    h('h3', { text: 'This bundle' }),
    h('dl', { class: 'kv' },
      h('dt', { text: 'Nodes' }), h('dd', { text: `${c.nodes.toLocaleString('en-GB')} (${c.genres.toLocaleString('en-GB')} genres, ${c.artists.toLocaleString('en-GB')} artists)` }),
      h('dt', { text: 'Edges' }), h('dd', { text: c.edges.toLocaleString('en-GB') }),
    ),
    h('p', { class: 'note', text: 'Years are shown with how reliable they are: source-dated, artist-derived or inferred. Inferred years are drawn dimmer. Genres without a date appear at 1960, and artists without a date at their genre’s year.' }),
  );
  return { el: dialog, open: () => dialog.showModal() };
}
