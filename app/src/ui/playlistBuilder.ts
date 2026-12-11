import type { LibraryHost } from '../library/host';
import { partialPlaylistMessage, playlistFailureMessage, loginStartMessage, configMessage, type Message } from '../library/messages';
import { MAX_NAME_LENGTH } from '../library/playlist/name';
import { builderAction, confirmationText, reasonLabel, suggestName } from '../library/playlist/text';
import type { ConfigResult } from '../library/config';
import type { PlanRow } from '../library/runtime';
import { h } from './dom';

export interface BuilderDeps {
  host: Pick<LibraryHost, 'planPlaylist' | 'findTracks' | 'createPlaylist' | 'startLogin' | 'playlistAccess'>;
  spotify: ConfigResult;
  nameOf(node: number): string | null;
  /** The library weights, when a library is loaded: unlocks the familiar-versus-new mix. */
  library(): ArrayLike<number> | null;
  /** Called just before the trip to Spotify for permission, so the selection can wait for the return. */
  beforeLogin(selection: readonly number[]): void;
}

export interface PlaylistBuilder {
  /** A section for the selection panel. */
  el: HTMLElement;
  /** The selection changed: the plan is dropped and the panel starts again. */
  setSelection(nodes: readonly number[]): void;
}

type Stage = 'options' | 'planning' | 'plan' | 'finding' | 'confirm' | 'creating' | 'done';

interface View {
  stage: Stage;
  message: Message | null;
  rows: PlanRow[];
  note: string | null;
  progress: string;
  found: { uris: string[]; albums: number; missing: number } | null;
  name: string;
  isPublic: boolean;
  link: string | null;
}

const ALBUM_CHOICES = [10, 20, 30, 40];
const TRACK_CHOICES = [1, 2, 3];
const MIX_CHOICES: [string, number][] = [
  ['Mostly familiar', 0.25],
  ['An even mix', 0.5],
  ['Mostly new to you', 0.75],
];

/**
 * Turns a selection into a Spotify playlist in steps the visitor can see: the albums chosen (local, nothing sent),
 * then the tracks found (needs the login), then a confirmation with name and visibility, and only then the create call.
 * All text from outside (album titles, names) goes in with textContent; the one link is checked in publish.ts.
 */
export function createPlaylistBuilder(deps: BuilderDeps): PlaylistBuilder {
  const view: View = { stage: 'options', message: null, rows: [], note: null, progress: '', found: null, name: '', isPublic: false, link: null };
  const opts = { albums: 30, perAlbum: 2, newShare: 0.5 };
  let selection: readonly number[] = [];
  let abort: AbortController | null = null;
  const root = h('section', { class: 'sec builder', hidden: true });
  const status = h('p', { class: 'note', role: 'status' });
  const body = h('div', { class: 'builder-body' });
  root.append(h('h4', { text: 'Make a playlist' }), status, body);

  function select(id: string, label: string, choices: [string, number][], value: number, onChange: (v: number) => void): HTMLElement {
    const el = h('select', { id, class: 'builder-select' }, ...choices.map(([text, v]) => h('option', { value: String(v), text, ...(v === value ? { selected: true } : {}) })));
    el.addEventListener('change', () => onChange(Number(el.value)));
    return h('div', { class: 'builder-field' }, h('label', { for: id, text: label }), el);
  }

  function button(label: string, onClick: () => void, primary = false, disabled = false): HTMLButtonElement {
    const b = h('button', { type: 'button', class: primary ? 'link-button primary' : 'link-button', text: label });
    b.disabled = disabled;
    b.addEventListener('click', onClick);
    return b;
  }

  function set(patch: Partial<View>): void {
    Object.assign(view, patch);
    render();
  }

  function render(): void {
    const text = view.stage === 'planning' ? 'Choosing albums' : view.stage === 'finding' ? view.progress : view.stage === 'creating' ? 'Creating the playlist on Spotify' : (view.message?.text ?? '');
    status.textContent = text;
    status.classList.toggle('error', view.message?.tone === 'error' && !['planning', 'finding', 'creating'].includes(view.stage));
    status.hidden = text === '';
    body.replaceChildren(...stageBody());
  }

  function stageBody(): HTMLElement[] {
    switch (view.stage) {
      case 'options':
        return [
          select('pl-albums', 'Albums', ALBUM_CHOICES.map((n) => [String(n), n]), opts.albums, (v) => (opts.albums = v)),
          select('pl-tracks', 'Tracks per album', TRACK_CHOICES.map((n) => [String(n), n]), opts.perAlbum, (v) => (opts.perAlbum = v)),
          ...(deps.library() ? [select('pl-mix', 'Mix', MIX_CHOICES, opts.newShare, (v) => (opts.newShare = v))] : []),
          h('p', { class: 'note', text: 'Picks albums from the selected genres, their subgenres and the artists linked to them. Nothing is sent to Spotify until you ask for tracks.' }),
          button('Choose albums', () => void plan(), true),
        ];
      case 'plan':
        return [planList(), actions()];
      case 'confirm':
        return [confirmForm()];
      case 'done':
        return [
          ...(view.link ? [h('a', { class: 'link-button', href: view.link, target: '_blank', rel: 'noopener noreferrer', text: 'Open in Spotify' })] : []),
          button('Start again', () => set({ stage: 'options', message: null, link: null })),
        ];
      case 'finding':
        return [button('Cancel', () => abort?.abort())];
      default:
        return [];
    }
  }

  function planList(): HTMLElement {
    const list = h('ol', { class: 'plan-list' });
    for (const r of view.rows) {
      const who = deps.nameOf(r.via) ?? '';
      const detail = [who, reasonLabel(r.reason), r.familiar ? 'in your library' : ''].filter((t) => t !== '').join(' · ');
      list.append(h('li', {}, h('span', { class: 'plan-title', text: r.year === null ? r.title : `${r.title} (${r.year})` }), h('span', { class: 'plan-detail', text: detail })));
    }
    const wrap = h('div', {}, h('p', { class: 'note', text: `${view.rows.length.toLocaleString('en-GB')} albums chosen.` }), list);
    if (view.note) wrap.append(h('p', { class: 'note', text: view.note }));
    return wrap;
  }

  function actions(): HTMLElement {
    const access = deps.host.playlistAccess();
    const action = builderAction(deps.spotify.ok, access);
    const row = h('div', { class: 'account-actions' });
    switch (action) {
      case 'unavailable':
        row.append(h('p', { class: 'note', text: deps.spotify.ok ? '' : configMessage(deps.spotify) }));
        break;
      case 'login':
        row.append(h('p', { class: 'note', text: 'Creating a playlist needs a Spotify login with permission to create playlists. Nothing else about your account is changed.' }), button('Log in with Spotify', () => void authorise(), true));
        break;
      case 'permission':
        row.append(h('p', { class: 'note', text: 'You are logged in for reading only. Spotify will ask you to allow creating playlists. You can remove access later in your Spotify account settings.' }), button('Allow playlist creation', () => void authorise(), true));
        break;
      case 'find':
        row.append(button('Find tracks', () => void findTracks(), true));
        break;
    }
    row.append(button('Back', () => set({ stage: 'options', message: null })));
    return row;
  }

  function confirmForm(): HTMLElement {
    const found = view.found;
    const name = h('input', { id: 'pl-name', class: 'builder-input', type: 'text', maxlength: String(MAX_NAME_LENGTH), autocomplete: 'off', value: view.name });
    name.addEventListener('input', () => (view.name = name.value));
    const radio = (id: string, label: string, isPublic: boolean): HTMLElement => {
      const input = h('input', { type: 'radio', name: 'pl-visibility', id, ...(view.isPublic === isPublic ? { checked: true } : {}) });
      input.addEventListener('change', () => {
        view.isPublic = isPublic;
        publicNote.hidden = !isPublic;
      });
      return h('label', { class: 'builder-radio', for: id }, input, h('span', { text: label }));
    };
    const publicNote = h('p', { class: 'note', text: 'Anyone with the link can see a public playlist, and it appears on your Spotify profile.', hidden: !view.isPublic });
    const create = button('Create playlist', () => void create_(), true);
    return h(
      'div', { class: 'confirm' },
      h('p', { class: 'note', text: found ? confirmationText(found) : '' }),
      h('div', { class: 'builder-field' }, h('label', { for: 'pl-name', text: 'Playlist name' }), name),
      h('div', { class: 'builder-field' }, h('span', { text: 'Visibility' }), radio('pl-private', 'Private', false), radio('pl-public', 'Public', true)),
      publicNote,
      h('div', { class: 'account-actions' }, create, button('Back', () => set({ stage: 'plan', message: null }))),
    );
  }

  async function plan(): Promise<void> {
    const mine = selection;
    set({ stage: 'planning', message: null });
    try {
      const out = await deps.host.planPlaylist(mine, { limit: opts.albums, perArtist: 2, newShare: opts.newShare }, deps.library());
      if (mine !== selection) return;
      if (out.status !== 'ok') return set({ stage: 'options', message: playlistFailureMessage(out.reason) });
      const notes: string[] = [];
      if (out.short) notes.push('Fewer albums than asked for had a Spotify link.');
      if (out.truncated) notes.push('Only the first 50 selected nodes were used.');
      set({ stage: 'plan', rows: out.rows, note: notes.join(' ') || null, message: null, name: suggestName(selection.map((n) => deps.nameOf(n) ?? '')) });
    } catch {
      if (mine === selection) set({ stage: 'options', message: playlistFailureMessage('albums-unavailable') });
    }
  }

  async function authorise(): Promise<void> {
    deps.beforeLogin(selection);
    set({ message: { tone: 'info', text: 'Opening the Spotify login' } });
    try {
      const out = await deps.host.startLogin({ playlist: true });
      if (out.status === 'redirecting') return;
      set({ message: out.status === 'failed' ? loginStartMessage(out.reason) : { tone: 'error', text: configMessage(out) } });
    } catch {
      set({ message: { tone: 'error', text: 'The login code could not be loaded. Check your connection and try again.' } });
    }
  }

  async function findTracks(): Promise<void> {
    const mine = selection;
    abort = new AbortController();
    const signal = abort.signal;
    set({ stage: 'finding', message: null, progress: 'Finding tracks' });
    try {
      const out = await deps.host.findTracks(view.rows, opts.perAlbum, (done, total) => {
        if (mine === selection) set({ progress: `Finding tracks: ${done} of ${total} albums` });
      }, signal);
      if (mine !== selection) return;
      if (out.status !== 'found') return set({ stage: 'plan', message: playlistFailureMessage(out.reason, out.retryAfterMs) });
      set({ stage: 'confirm', found: { uris: out.uris, albums: out.albums, missing: out.missing }, message: null });
    } catch {
      if (mine === selection) set({ stage: 'plan', message: signal.aborted ? { tone: 'info', text: 'Cancelled. Nothing was created.' } : playlistFailureMessage('network') });
    }
  }

  async function create_(): Promise<void> {
    const found = view.found;
    if (!found) return;
    const mine = selection;
    set({ stage: 'creating', message: null });
    try {
      const out = await deps.host.createPlaylist({ name: view.name, isPublic: view.isPublic, uris: found.uris });
      if (mine !== selection) return;
      if (out.status === 'done') return set({ stage: 'done', link: out.url, message: { tone: 'info', text: `Playlist created with ${out.tracks.toLocaleString('en-GB')} tracks.` } });
      if (out.status === 'partial') return set({ stage: 'done', link: out.url, message: partialPlaylistMessage(out.added, out.of, out.reason, out.retryAfterMs) });
      set({ stage: 'confirm', message: playlistFailureMessage(out.reason, 'retryAfterMs' in out ? out.retryAfterMs : undefined) });
    } catch {
      if (mine === selection) set({ stage: 'confirm', message: playlistFailureMessage('network') });
    }
  }

  return {
    el: root,
    setSelection(nodes) {
      if (nodes.length === selection.length && nodes.every((n, i) => n === selection[i])) return;
      abort?.abort();
      selection = [...nodes];
      root.hidden = nodes.length === 0;
      Object.assign(view, { stage: 'options', message: null, rows: [], note: null, found: null, link: null });
      render();
    },
  };
}
