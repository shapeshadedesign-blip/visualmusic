import type { BootCallback } from '../library/auth/callback';
import type { ConfigResult } from '../library/config';
import type { LibraryHost } from '../library/host';
import { callbackMessage, configMessage, coverageDetails, coverageText, loadFailureMessage, loginStartMessage, type Message } from '../library/messages';
import { MAX_PASTE_CHARS } from '../library/paste';
import type { LoadedLibrary, LoadOutcome } from '../library/runtime';
import { h } from './dom';

export interface AccountDeps {
  host: Pick<LibraryHost, 'startLogin' | 'finishLogin' | 'loadSpotify' | 'loadPasted' | 'logout' | 'signedIn'>;
  spotify: ConfigResult;
  /** A library loaded (or was replaced), or null when it was cleared. The app turns this into the library lens. */
  onLibrary(library: LoadedLibrary | null): void;
  /** The login the page was opened for has been settled (signed in or not), before the library starts to load. */
  onLoginSettled?(): void;
}

export interface AccountPanel {
  /** A section for the Controls panel. */
  el: HTMLElement;
  /** Finishes a login the page was opened for, after boot has read and stripped the address. */
  handleCallback(boot: BootCallback): Promise<void>;
}

interface View {
  signedIn: boolean;
  busy: string | null;
  message: Message | null;
  library: LoadedLibrary | null;
}

const SOURCE_LABEL = { spotify: 'from Spotify', paste: 'from your list' } as const;

/**
 * Login, the coverage readout and the paste-a-list source. The Spotify and matching code arrives through the host
 * by dynamic import on the first click, so this file only builds DOM. External text (none is shown today) would go
 * in with textContent, as everything here does.
 */
export function createAccount(deps: AccountDeps): AccountPanel {
  const view: View = { signedIn: false, busy: null, message: null, library: null };
  const root = h('section', { class: 'sec account' });
  const body = h('div', { class: 'account-body' });
  const status = h('p', { class: 'note', role: 'status' });
  const paste = h('textarea', { id: 'paste-list', class: 'paste', rows: '5', maxlength: String(MAX_PASTE_CHARS), spellcheck: 'false', autocomplete: 'off', placeholder: 'Paste one artist per line' });
  const pasteButton = h('button', { type: 'button', class: 'link-button', text: 'Show on the map' });
  const pasteBox = h(
    'details', { class: 'paste-box' },
    h('summary', { text: 'Paste a list of artists' }),
    h('label', { class: 'note', for: 'paste-list', text: 'Artists, one per line. Works without logging in.' }),
    paste,
    pasteButton,
  );
  root.append(h('h2', { text: 'Your library' }), status, body, pasteBox);

  function button(label: string, onClick: () => void, disabled = false): HTMLButtonElement {
    const b = h('button', { type: 'button', class: 'link-button', text: label });
    b.disabled = disabled || view.busy !== null;
    b.addEventListener('click', onClick);
    return b;
  }

  function render(): void {
    const text = view.busy ?? view.message?.text ?? '';
    status.textContent = text;
    status.classList.toggle('error', view.busy === null && view.message?.tone === 'error');
    status.hidden = text === '';
    pasteButton.disabled = view.busy !== null;
    body.replaceChildren();
    const lib = view.library;
    if (lib) {
      const lines = coverageDetails(lib.coverage);
      if (lib.truncated) lines.push('the list was long, so only the first part was read');
      body.append(h('p', { class: 'coverage', text: coverageText(lib.coverage) }), h('p', { class: 'note', text: SOURCE_LABEL[lib.source] }));
      if (lines.length > 0) body.append(h('ul', { class: 'coverage-details' }, ...lines.map((t) => h('li', { text: t }))));
    }
    const actions = h('div', { class: 'account-actions' });
    if (view.signedIn) {
      actions.append(button(lib?.source === 'spotify' ? 'Refresh from Spotify' : 'Load my Spotify library', () => void loadSpotify()), button('Log out', logout));
    } else {
      const unavailable = deps.spotify.ok ? null : deps.spotify;
      actions.append(button('Log in with Spotify', () => void login(), unavailable !== null));
      if (unavailable) body.append(h('p', { class: 'note', text: configMessage(unavailable) }));
      else body.append(h('p', { class: 'note', text: 'Reads your top artists and recent plays. Nothing is stored: it stays in this tab and goes when you close or reload it.' }));
    }
    if (lib && lib.source === 'paste') actions.append(button('Clear library', clear));
    body.append(actions);
  }

  function set(patch: Partial<View>): void {
    Object.assign(view, patch);
    render();
  }

  function applyLoad(out: LoadOutcome): void {
    if (out.status === 'loaded') {
      set({ busy: null, message: null, library: out.library });
      deps.onLibrary(out.library);
      return;
    }
    const msg = loadFailureMessage(out.reason, out.retryAfterMs);
    // The session is over: show the signed-out view so the button says "Log in" again.
    const ended = out.reason === 'unauthorised' || out.reason === 'signed-out';
    set({ busy: null, message: msg, signedIn: ended ? false : view.signedIn });
  }

  async function login(): Promise<void> {
    set({ busy: 'Opening the Spotify login', message: null });
    try {
      const out = await deps.host.startLogin();
      if (out.status === 'redirecting') return;
      set({ busy: null, message: out.status === 'failed' ? loginStartMessage(out.reason) : { tone: 'error', text: configMessage(out) } });
    } catch {
      set({ busy: null, message: { tone: 'error', text: 'The login code could not be loaded. Check your connection and try again.' } });
    }
  }

  async function loadSpotify(): Promise<void> {
    set({ busy: 'Reading your Spotify library', message: null });
    try {
      applyLoad(await deps.host.loadSpotify());
    } catch {
      set({ busy: null, message: loadFailureMessage('network') });
    }
  }

  async function loadPasted(): Promise<void> {
    set({ busy: 'Matching your list', message: null });
    try {
      applyLoad(await deps.host.loadPasted(paste.value));
    } catch {
      set({ busy: null, message: { tone: 'error', text: 'The matching code could not be loaded. Check your connection and try again.' } });
    }
  }

  function logout(): void {
    deps.host.logout();
    const had = view.library !== null;
    set({ signedIn: false, busy: null, message: { tone: 'info', text: 'Logged out. To remove the app’s access completely, use the apps page in your Spotify account settings.' }, library: null });
    if (had) deps.onLibrary(null);
  }

  function clear(): void {
    set({ library: null, message: null });
    deps.onLibrary(null);
  }

  pasteButton.addEventListener('click', () => void loadPasted());

  render();
  return {
    el: root,
    async handleCallback(boot) {
      if (boot.params.kind === 'none') return;
      set({ busy: 'Finishing the login', message: null });
      try {
        const out = await deps.host.finishLogin(boot).finally(() => deps.onLoginSettled?.());
        if (out.status === 'signed-in') {
          set({ signedIn: true });
          await loadSpotify();
          return;
        }
        set({ busy: null, message: callbackMessage(out) });
      } catch {
        set({ busy: null, message: { tone: 'error', text: 'The login code could not be loaded. Check your connection and try again.' } });
      }
    },
  };
}
