import type { LibraryHost } from '../library/host';
import {
  CANCELLED_MESSAGE,
  configMessage,
  EMPTY_NAME_MESSAGE,
  loginStartMessage,
  partialPlaylistMessage,
  playlistFailureMessage,
  UNCERTAIN_PLAYLIST_MESSAGE,
  type Message,
} from '../library/messages';
import { cleanPlaylistName, MAX_NAME_LENGTH } from '../library/playlist/name';
import { builderAction, confirmationText, reasonLabel, suggestName } from '../library/playlist/text';
import type { ConfigResult, Visibility } from '../library/config';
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
  /** A section for the selection panel: the steps up to and including the confirmation. */
  el: HTMLElement;
  /** A panel of its own for the result of a create, which stays whatever the selection is by then. */
  outcome: HTMLElement;
  /** The selection changed: the plan is dropped and the panel starts again (unless a create is running). */
  setSelection(nodes: readonly number[]): void;
  /** The visitor is back from Spotify and the login is still being finished: offer no login or permission step until it is. */
  setWaiting(on: boolean): void;
}

type Stage = 'options' | 'planning' | 'plan' | 'finding' | 'confirm' | 'creating';

interface View {
  stage: Stage;
  message: Message | null;
  rows: PlanRow[];
  note: string | null;
  progress: string;
  found: { uris: string[]; albums: number; missing: number } | null;
  name: string;
  isPublic: boolean;
  /** A create ended without saying whether the playlist exists. Stays until a playlist is known to exist or the visitor confirms a new try. */
  uncertain: boolean;
  /** The visitor ticked the box that says they checked Spotify. */
  retryOk: boolean;
}

/** What a finished create left behind. Shown in its own panel until dismissed. */
interface Outcome {
  message: Message;
  link: { href: string; label: string } | null;
}

const ALBUM_CHOICES = [10, 20, 30, 40];
const TRACK_CHOICES = [1, 2, 3];
const MIX_CHOICES: [string, number][] = [
  ['Mostly familiar', 0.25],
  ['An even mix', 0.5],
  ['Mostly new to you', 0.75],
];
const SPOTIFY_HOME = 'https://open.spotify.com/';

/** A link from Spotify is used only if it points at open.spotify.com (publish.ts checks too; this is the second look). */
function spotifyLink(url: string | null, label: string): Outcome['link'] {
  return url !== null && url.startsWith(SPOTIFY_HOME) ? { href: url, label } : null;
}

/**
 * Turns a selection into a Spotify playlist in steps the visitor can see: the albums chosen (local, nothing sent),
 * then the tracks found (needs the login), then a confirmation with name and visibility, and only then the create call.
 * All text from outside (album titles, names) goes in with textContent; the one link is checked in publish.ts.
 *
 * A create is the one step that cannot be undone from here, so its result lives in a panel of its own: it is shown
 * whatever the selection has become, and an unclear failure asks for a second confirmation before another create.
 */
export function createPlaylistBuilder(deps: BuilderDeps): PlaylistBuilder {
  const view: View = { stage: 'options', message: null, rows: [], note: null, progress: '', found: null, name: '', isPublic: false, uncertain: false, retryOk: false };
  const opts = { albums: 10, perAlbum: 2, newShare: 0.5 };
  let selection: readonly number[] = [];
  let abort: AbortController | null = null;
  let waiting = false;
  /** A create is on its way to Spotify. */
  let creating = false;
  /** The selection changed while it ran, so the section is no longer the place to show how it went. */
  let stale = false;
  let outcome: Outcome | null = null;

  const root = h('section', { class: 'sec builder', hidden: true });
  const status = h('p', { class: 'note', role: 'status', tabindex: -1 });
  const body = h('div', { class: 'builder-body' });
  root.append(h('h4', { text: 'Make a playlist' }), status, body);

  const panel = h('aside', { class: 'panel playlist-outcome', 'aria-label': 'Playlist result', hidden: true });

  function select(id: string, label: string, choices: [string, number][], value: number, onChange: (v: number) => void, first = false): HTMLElement {
    const el = h('select', { id, class: 'builder-select', ...(first ? { 'data-focus': '1' } : {}) }, ...choices.map(([text, v]) => h('option', { value: String(v), text, ...(v === value ? { selected: true } : {}) })));
    el.addEventListener('change', () => onChange(Number(el.value)));
    return h('div', { class: 'builder-field' }, h('label', { for: id, text: label }), el);
  }

  function button(label: string, onClick: () => void, primary = false, disabled = false): HTMLButtonElement {
    const b = h('button', { type: 'button', class: primary ? 'link-button primary' : 'link-button', text: label });
    b.disabled = disabled;
    b.addEventListener('click', onClick);
    return b;
  }

  /**
   * Changes the view. The steps are rebuilt only when the stage changes, so a progress tick does not replace the
   * Cancel button (and its focus). A stage change moves focus to the new stage, unless `focus` is false.
   */
  function set(patch: Partial<View>, focus = true): void {
    Object.assign(view, patch);
    const moved = 'stage' in patch;
    render(moved);
    if (moved && focus) focusStage();
  }

  function render(rebuild = true): void {
    const text = view.stage === 'planning' ? 'Choosing albums' : view.stage === 'finding' ? view.progress : view.stage === 'creating' ? 'Creating the playlist on Spotify' : (view.message?.text ?? '');
    status.textContent = text;
    status.classList.toggle('error', view.message?.tone === 'error' && !['planning', 'finding', 'creating'].includes(view.stage));
    status.hidden = text === '';
    if (rebuild) body.replaceChildren(...stageBody());
  }

  /** The first control of the new stage, or its heading line; the status line when the stage has neither. */
  function focusStage(): void {
    if (root.hidden) return;
    const target = body.querySelector('[data-focus="1"]') ?? status;
    (target as HTMLElement).focus();
  }

  function stageBody(): HTMLElement[] {
    switch (view.stage) {
      case 'options':
        return [
          select('pl-albums', 'Albums', ALBUM_CHOICES.map((n) => [String(n), n]), opts.albums, (v) => (opts.albums = v), true),
          select('pl-tracks', 'Tracks per album', TRACK_CHOICES.map((n) => [String(n), n]), opts.perAlbum, (v) => (opts.perAlbum = v)),
          ...(deps.library() ? [select('pl-mix', 'Mix', MIX_CHOICES, opts.newShare, (v) => (opts.newShare = v))] : []),
          h('p', { class: 'note', text: 'Picks the most notable albums from the selected genres, their subgenres and the artists linked to them. Nothing is sent to Spotify until you ask for tracks.' }),
          button('Choose albums', () => void plan(), true),
        ];
      case 'plan':
        return [planList(), actions()];
      case 'confirm':
        return [confirmForm()];
      case 'finding': {
        const cancel = button('Cancel', () => {
          set({ progress: 'Cancelling' });
          abort?.abort();
        });
        cancel.setAttribute('data-focus', '1');
        return [cancel];
      }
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
    const wrap = h('div', {}, h('p', { class: 'note', tabindex: -1, 'data-focus': '1', text: `${view.rows.length.toLocaleString('en-GB')} albums chosen.` }), list);
    if (view.note) wrap.append(h('p', { class: 'note', text: view.note }));
    return wrap;
  }

  function actions(): HTMLElement {
    const row = h('div', { class: 'account-actions' });
    if (waiting) {
      // Back from Spotify and the login is still being finished: offering "Log in" now would send the visitor round again.
      row.append(h('p', { class: 'note', text: 'Finishing the Spotify login' }));
    } else {
      const action = builderAction(deps.spotify.ok, deps.host.playlistAccess('private'));
      switch (action) {
        case 'unavailable':
          row.append(h('p', { class: 'note', text: deps.spotify.ok ? '' : configMessage(deps.spotify) }));
          break;
        case 'login':
          row.append(h('p', { class: 'note', text: 'Creating a playlist needs a Spotify login with permission to create playlists. Nothing else about your account is changed.' }), button('Log in with Spotify', () => void authorise('private'), true));
          break;
        case 'permission':
          row.append(h('p', { class: 'note', text: 'You are logged in for reading only. Spotify will ask you to allow creating playlists. You can remove access later in your Spotify account settings.' }), button('Allow playlist creation', () => void authorise('private'), true));
          break;
        case 'find':
          row.append(button('Find tracks', () => void findTracks(), true));
          break;
      }
    }
    row.append(button('Back', () => set({ stage: 'options', message: null })));
    return row;
  }

  function confirmForm(): HTMLElement {
    const found = view.found;
    const name = h('input', { id: 'pl-name', class: 'builder-input', type: 'text', maxlength: String(MAX_NAME_LENGTH), autocomplete: 'off', value: view.name, 'data-focus': '1' });
    name.addEventListener('input', () => (view.name = name.value));
    const visibility = (): Visibility => (view.isPublic ? 'public' : 'private');

    const publicNote = h('p', { class: 'note', text: 'Anyone with the link can see a public playlist, and it appears on your Spotify profile.', hidden: !view.isPublic });
    const permissionNote = h('p', { class: 'note', hidden: true, text: 'A public playlist needs one more permission from Spotify. You will be taken to Spotify and back, and will need to choose albums again.' });
    const create = h('button', { type: 'button', class: 'link-button primary', text: 'Create playlist' });

    /** The one button does what the visitor's standing allows: create, or first ask Spotify for the permission that is missing. */
    function refreshCreate(): void {
      const access = deps.host.playlistAccess(visibility());
      create.textContent = access === 'ready' ? 'Create playlist' : access === 'signed-out' ? 'Log in with Spotify' : view.isPublic ? 'Allow public playlists' : 'Allow playlist creation';
      create.disabled = access === 'ready' && view.uncertain && !view.retryOk;
      permissionNote.hidden = !(view.isPublic && access === 'needs-permission');
    }
    create.addEventListener('click', () => {
      if (deps.host.playlistAccess(visibility()) === 'ready') void create_();
      else void authorise(visibility());
    });

    const radio = (id: string, label: string, isPublic: boolean): HTMLElement => {
      const input = h('input', { type: 'radio', name: 'pl-visibility', id, ...(view.isPublic === isPublic ? { checked: true } : {}) });
      input.addEventListener('change', () => {
        view.isPublic = isPublic;
        publicNote.hidden = !isPublic;
        refreshCreate();
      });
      return h('label', { class: 'builder-radio', for: id }, input, h('span', { text: label }));
    };

    const retry = h('input', { type: 'checkbox', id: 'pl-retry', ...(view.retryOk ? { checked: true } : {}) });
    retry.addEventListener('change', () => {
      view.retryOk = retry.checked;
      refreshCreate();
    });
    const retryField = view.uncertain
      ? h('div', { class: 'builder-field builder-stack' }, h('p', { class: 'note warn', text: UNCERTAIN_PLAYLIST_MESSAGE.text }), h('label', { class: 'builder-radio', for: 'pl-retry' }, retry, h('span', { text: 'I have checked Spotify and want to create another playlist' })))
      : null;

    refreshCreate();
    return h(
      'div', { class: 'confirm' },
      h('p', { class: 'note', text: found ? confirmationText(found) : '' }),
      h('div', { class: 'builder-field' }, h('label', { for: 'pl-name', text: 'Playlist name' }), name),
      h('fieldset', { class: 'builder-field builder-fieldset' }, h('legend', { text: 'Visibility' }), radio('pl-private', 'Private', false), radio('pl-public', 'Public', true)),
      publicNote,
      permissionNote,
      retryField,
      h('div', { class: 'account-actions' }, create, button('Back', () => set({ stage: 'plan', message: null }))),
    );
  }

  async function plan(): Promise<void> {
    if (view.stage !== 'options') return;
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

  async function authorise(visibility: Visibility): Promise<void> {
    deps.beforeLogin(selection);
    set({ message: { tone: 'info', text: 'Opening the Spotify login' } });
    try {
      const out = await deps.host.startLogin({ playlist: visibility });
      if (out.status === 'redirecting') return;
      set({ message: out.status === 'failed' ? loginStartMessage(out.reason) : { tone: 'error', text: configMessage(out) } });
    } catch {
      set({ message: { tone: 'error', text: 'The login code could not be loaded. Check your connection and try again.' } });
    }
  }

  async function findTracks(): Promise<void> {
    if (view.stage !== 'plan') return;
    const mine = selection;
    abort = new AbortController();
    const signal = abort.signal;
    set({ stage: 'finding', message: null, progress: 'Finding tracks' });
    try {
      const out = await deps.host.findTracks(view.rows, opts.perAlbum, (done, total) => {
        if (mine === selection) set({ progress: `Finding tracks: ${done} of ${total} albums` });
      }, signal);
      if (mine !== selection) return;
      // A cancel comes first: whatever the lookups reported on the way out, the visitor asked to stop.
      if (signal.aborted) return set({ stage: 'plan', message: CANCELLED_MESSAGE });
      if (out.status !== 'found') return set({ stage: 'plan', message: playlistFailureMessage(out.reason, out.retryAfterMs) });
      set({ stage: 'confirm', found: { uris: out.uris, albums: out.albums, missing: out.missing }, message: null });
    } catch {
      if (mine === selection) set({ stage: 'plan', message: signal.aborted ? CANCELLED_MESSAGE : playlistFailureMessage('network') });
    }
  }

  /** What to tell the visitor about a finished create, and whether it leaves a playlist behind. */
  function describe(out: Awaited<ReturnType<LibraryHost['createPlaylist']>>): { outcome: Outcome; exists: boolean; unclear: boolean } {
    switch (out.status) {
      case 'done':
        return { outcome: { message: { tone: 'info', text: `Playlist created with ${out.tracks.toLocaleString('en-GB')} tracks.` }, link: spotifyLink(out.url, 'Open in Spotify') }, exists: true, unclear: false };
      case 'partial':
        return { outcome: { message: partialPlaylistMessage(out.added, out.of, out.reason, out.retryAfterMs), link: spotifyLink(out.url, 'Open in Spotify') }, exists: true, unclear: false };
      case 'uncertain':
        return { outcome: { message: UNCERTAIN_PLAYLIST_MESSAGE, link: { href: SPOTIFY_HOME, label: 'Open Spotify' } }, exists: false, unclear: true };
      case 'failed':
        return { outcome: { message: playlistFailureMessage(out.reason, 'retryAfterMs' in out ? out.retryAfterMs : undefined), link: null }, exists: false, unclear: false };
    }
  }

  async function create_(): Promise<void> {
    const found = view.found;
    if (view.stage !== 'confirm' || creating || !found) return;
    // The host would turn an empty name into a vague failure: say what is wrong, here, before anything is sent.
    const name = cleanPlaylistName(view.name);
    if (name === null) {
      set({ message: EMPTY_NAME_MESSAGE });
      (body.querySelector('[data-focus="1"]') as HTMLElement | null)?.focus();
      return;
    }
    // After an unclear failure a second create needs the visitor's word that they looked at Spotify.
    if (view.uncertain && !view.retryOk) return;
    creating = true;
    stale = false;
    outcome = null;
    set({ stage: 'creating', message: null, retryOk: false });
    renderOutcome(false);
    let result: ReturnType<typeof describe>;
    try {
      result = describe(await deps.host.createPlaylist({ name, isPublic: view.isPublic, uris: found.uris }));
    } catch {
      // The request may have been sent before whatever threw: as unclear as a timeout.
      result = describe({ status: 'uncertain' });
    }
    creating = false;
    outcome = result.outcome;
    if (result.exists) view.uncertain = false;
    else if (result.unclear) view.uncertain = true;
    const quiet = stale;
    if (quiet) {
      // The selection moved on while this ran: the section starts afresh for it, and only the panel carries the result.
      stale = false;
      reset();
    } else if (result.exists) {
      Object.assign(view, { rows: [], found: null, note: null });
      set({ stage: 'options', message: null }, false);
    } else {
      set({ stage: 'confirm', message: null }, false);
    }
    renderOutcome(!quiet);
  }

  /** The result of the last create, in a panel that is visible whatever the selection is. */
  function renderOutcome(focus: boolean): void {
    if (creating && stale) {
      panel.replaceChildren(h('h4', { text: 'Playlist' }), h('p', { class: 'note', role: 'status', text: 'Creating the playlist on Spotify' }));
      panel.hidden = false;
      return;
    }
    if (outcome === null) {
      panel.hidden = true;
      panel.replaceChildren();
      return;
    }
    const current = outcome;
    const heading = h('h4', { tabindex: -1, 'aria-describedby': 'pl-outcome-text', text: 'Playlist' });
    const text = h('p', { id: 'pl-outcome-text', class: current.message.tone === 'error' ? 'note error' : 'note', role: 'status', text: current.message.text });
    const dismiss = button('Dismiss', () => {
      outcome = null;
      renderOutcome(false);
      focusStage();
    });
    panel.replaceChildren(
      heading,
      text,
      h('div', { class: 'account-actions' }, ...(current.link ? [h('a', { class: 'link-button', href: current.link.href, target: '_blank', rel: 'noopener noreferrer', text: current.link.label })] : []), dismiss),
    );
    panel.hidden = false;
    if (focus) heading.focus();
  }

  function reset(): void {
    Object.assign(view, { stage: 'options', message: null, rows: [], note: null, found: null, retryOk: false });
    render();
  }

  return {
    el: root,
    outcome: panel,
    setSelection(nodes) {
      if (nodes.length === selection.length && nodes.every((n, i) => n === selection[i])) return;
      selection = [...nodes];
      root.hidden = nodes.length === 0;
      if (creating) {
        // A create is under way and cannot be taken back: leave it alone, and show how it ends in the panel.
        stale = true;
        renderOutcome(false);
        return;
      }
      abort?.abort();
      reset();
    },
    setWaiting(on) {
      waiting = on;
      if (view.stage === 'plan') render();
    },
  };
}
