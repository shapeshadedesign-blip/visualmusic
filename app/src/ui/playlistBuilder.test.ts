import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigResult } from '../library/config';
import type { PlanRow } from '../library/runtime';

// The tests run in node, so the builder's `h` helper is replaced by a minimal element tree: just enough to build the
// panel, press its buttons, type in its fields and see where focus went (the same approach as listen/dock.test.ts).
const { FakeEl, h } = vi.hoisted(() => {
  type Node = FakeEl | string;
  class FakeEl {
    static focusLog: FakeEl[] = [];
    readonly attrs = new Map<string, string>();
    readonly listeners = new Map<string, Array<() => void>>();
    children: Node[] = [];
    parent: FakeEl | null = null;
    className = '';
    disabled = false;
    checked = false;
    value = '';
    constructor(readonly tag: string) {}
    get hidden(): boolean { return this.attrs.has('hidden'); }
    set hidden(v: boolean) { if (v) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); }
    get textContent(): string { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
    set textContent(v: string) { this.replaceChildren(v); }
    get classList() {
      const self = this;
      return {
        toggle(cls: string, force?: boolean): void {
          const set = new Set(self.className.split(' ').filter((c) => c !== ''));
          if (force ?? !set.has(cls)) set.add(cls); else set.delete(cls);
          self.className = [...set].join(' ');
        },
        contains: (cls: string): boolean => self.className.split(' ').includes(cls),
      };
    }
    setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
    getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
    addEventListener(type: string, fn: () => void): void { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
    fire(type: string): void { this.listeners.get(type)?.forEach((fn) => fn()); }
    click(): void { this.fire('click'); }
    focus(): void { FakeEl.focusLog.push(this); }
    append(...nodes: Node[]): void {
      for (const n of nodes) {
        if (typeof n !== 'string') n.parent = this;
        this.children.push(n);
      }
    }
    replaceChildren(...nodes: Node[]): void {
      for (const c of this.children) if (typeof c !== 'string') c.parent = null;
      this.children = [];
      this.append(...nodes);
    }
    findAll(pred: (el: FakeEl) => boolean): FakeEl[] {
      return this.children.flatMap((c) => (typeof c === 'string' ? [] : [...(pred(c) ? [c] : []), ...c.findAll(pred)]));
    }
    /** Supports `tag`, `[attr="value"]` and `tag[attr="value"]`. */
    querySelector(sel: string): FakeEl | null {
      const m = /^(\w+)?(?:\[([\w-]+)="([^"]*)"\])?$/.exec(sel);
      if (!m) throw new Error(`unsupported selector ${sel}`);
      return this.findAll((el) => (!m[1] || el.tag === m[1]) && (!m[2] || el.attrs.get(m[2]) === m[3]))[0] ?? null;
    }
  }
  function h(tag: string, props: Record<string, unknown> = {}, ...children: Array<Node | null | undefined | false>): FakeEl {
    const el = new FakeEl(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'text') el.textContent = String(v);
      else if (k === 'value') el.value = String(v);
      else if (k === 'checked') el.checked = true;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children) if (c) el.append(c);
    return el;
  }
  return { FakeEl, h };
});
vi.mock('./dom', () => ({ h }));

const { createPlaylistBuilder } = await import('./playlistBuilder');

type El = InstanceType<typeof FakeEl>;
const TRACK = `spotify:track:${'t'.repeat(22)}`;
const LINK = `https://open.spotify.com/playlist/${'p'.repeat(22)}`;
const row: PlanRow = { album: 0, title: 'Kind of Blue', year: 1959, spotifyId: 'a'.repeat(22), via: 1, reason: 'genre', familiar: false };

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

type Access = 'signed-out' | 'needs-permission' | 'ready';

function setup(access: (v: 'private' | 'public') => Access = () => 'ready') {
  const host = {
    planPlaylist: vi.fn((): Promise<unknown> => Promise.resolve({ status: 'ok' as const, rows: [row], short: false, truncated: false })),
    findTracks: vi.fn((..._args: unknown[]): Promise<unknown> => Promise.resolve({ status: 'found' as const, uris: [TRACK], albums: 1, missing: 0 })),
    createPlaylist: vi.fn((..._args: unknown[]): Promise<unknown> => Promise.resolve({ status: 'done', url: LINK, tracks: 1 })),
    startLogin: vi.fn((..._args: unknown[]) => Promise.resolve({ status: 'redirecting' as const })),
    playlistAccess: vi.fn(access),
  };
  const beforeLogin = vi.fn();
  const spotify = { ok: true } as unknown as ConfigResult;
  const builder = createPlaylistBuilder({ host: host as never, spotify, nameOf: () => 'jazz', library: () => null, beforeLogin });
  builder.setSelection([1]);
  const root = builder.el as unknown as El;
  const panel = builder.outcome as unknown as El;
  const button = (label: string, within: El = root): El | undefined => within.findAll((e) => e.tag === 'button' && e.textContent === label)[0];
  const press = (label: string): void => {
    const b = button(label);
    if (!b) throw new Error(`no "${label}" button`);
    b.click();
  };
  const status = (): string => (root.querySelector('p') as El).textContent;
  const statusEl = (): El => root.findAll((e) => e.attrs.get('role') === 'status')[0] as El;
  /** Gets to the confirmation: albums chosen, tracks found. */
  async function toConfirm(): Promise<void> {
    press('Choose albums');
    await flush();
    press('Find tracks');
    await flush();
  }
  return { builder, host, root, panel, button, press, beforeLogin, toConfirm, statusEl, status };
}

beforeEach(() => {
  FakeEl.focusLog = [];
});

describe('the create step', () => {
  it('sends one create when the button is pressed twice', async () => {
    const t = setup();
    await t.toConfirm();
    const pending = deferred<unknown>();
    t.host.createPlaylist.mockReturnValue(pending.promise);
    const create = t.button('Create playlist') as El;
    create.click();
    create.click();
    expect(t.host.createPlaylist).toHaveBeenCalledTimes(1);
    pending.resolve({ status: 'done', url: LINK, tracks: 1 });
    await flush();
    create.click();
    expect(t.host.createPlaylist).toHaveBeenCalledTimes(1);
  });

  it('shows how a create went in its own panel, with the link', async () => {
    const t = setup();
    await t.toConfirm();
    t.press('Create playlist');
    await flush();
    expect(t.panel.hidden).toBe(false);
    expect(t.panel.textContent).toContain('Playlist created with 1 tracks.');
    const link = t.panel.findAll((e) => e.tag === 'a')[0] as El;
    expect(link.getAttribute('href')).toBe(LINK);
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('keeps no link that does not point at open.spotify.com', async () => {
    const t = setup();
    await t.toConfirm();
    t.host.createPlaylist.mockResolvedValue({ status: 'done', url: 'https://evil.example/x', tracks: 1 });
    t.press('Create playlist');
    await flush();
    expect(t.panel.findAll((e) => e.tag === 'a')).toHaveLength(0);
  });

  it('shows the outcome even when the selection changed or was cleared while it ran', async () => {
    const t = setup();
    await t.toConfirm();
    const pending = deferred<unknown>();
    t.host.createPlaylist.mockReturnValue(pending.promise);
    t.press('Create playlist');

    t.builder.setSelection([]);
    expect(t.root.hidden).toBe(true);
    // The create keeps running and the panel says so, without the section being reset under it.
    expect(t.panel.hidden).toBe(false);
    expect(t.panel.textContent).toContain('Creating the playlist on Spotify');

    pending.resolve({ status: 'done', url: LINK, tracks: 1 });
    await flush();
    expect(t.panel.hidden).toBe(false);
    expect(t.panel.textContent).toContain('Playlist created with 1 tracks.');
    expect((t.panel.findAll((e) => e.tag === 'a')[0] as El).getAttribute('href')).toBe(LINK);
    // No stray focus move from a panel the visitor has left.
    expect(FakeEl.focusLog.at(-1)).not.toBe(t.panel.querySelector('h4'));
    // The next selection starts afresh.
    t.builder.setSelection([2]);
    expect(t.button('Choose albums')).toBeDefined();
    expect(t.panel.hidden).toBe(false);
  });

  it('shows a partial result and a refused one in the panel too', async () => {
    const t = setup();
    await t.toConfirm();
    t.host.createPlaylist.mockResolvedValue({ status: 'partial', url: LINK, added: 100, of: 150, reason: 'rate-limited', retryAfterMs: 4000 });
    t.press('Create playlist');
    await flush();
    expect(t.panel.textContent).toContain('only 100 of 150 tracks were added');
    expect(t.panel.findAll((e) => e.tag === 'a')).toHaveLength(1);

    const u = setup();
    await u.toConfirm();
    u.host.createPlaylist.mockResolvedValue({ status: 'failed', reason: 'rate-limited', retryAfterMs: 4000 });
    u.press('Create playlist');
    await flush();
    expect(u.panel.textContent).toContain('Spotify asked to slow down');
    // A plain refusal made nothing, so the plain button is back.
    expect((u.button('Create playlist') as El).disabled).toBe(false);
  });

  it('does not put the plain button back after an unclear failure, and needs a second confirmation', async () => {
    const t = setup();
    await t.toConfirm();
    t.host.createPlaylist.mockResolvedValueOnce({ status: 'uncertain' });
    t.press('Create playlist');
    await flush();
    expect(t.panel.textContent).toContain('The playlist may have been created. Check Spotify before trying again.');

    const again = t.button('Create playlist') as El;
    expect(again.disabled).toBe(true);
    again.click();
    expect(t.host.createPlaylist).toHaveBeenCalledTimes(1);

    const tick = t.root.findAll((e) => e.tag === 'input' && e.getAttribute('type') === 'checkbox')[0] as El;
    tick.checked = true;
    tick.fire('change');
    expect(again.disabled).toBe(false);
    again.click();
    await flush();
    expect(t.host.createPlaylist).toHaveBeenCalledTimes(2);
    expect(t.panel.textContent).toContain('Playlist created');
    // Once a playlist is known to exist nothing is unclear any more: the next confirmation has no gate.
    await t.toConfirm();
    expect((t.button('Create playlist') as El).disabled).toBe(false);
  });

  it('keeps the confirmation gate across a change of selection', async () => {
    const t = setup();
    await t.toConfirm();
    t.host.createPlaylist.mockResolvedValueOnce({ status: 'uncertain' });
    t.press('Create playlist');
    await flush();
    t.builder.setSelection([2]);
    await t.toConfirm();
    expect((t.button('Create playlist') as El).disabled).toBe(true);
  });

  it('treats an exception from the host as unclear, since the request may have been sent', async () => {
    const t = setup();
    await t.toConfirm();
    t.host.createPlaylist.mockRejectedValueOnce(new Error('boom'));
    t.press('Create playlist');
    await flush();
    expect(t.panel.textContent).toContain('may have been created');
    expect((t.button('Create playlist') as El).disabled).toBe(true);
  });

  it('rejects an empty name before calling the host, and puts focus on the field', async () => {
    const t = setup();
    await t.toConfirm();
    const name = t.root.querySelector('input') as El;
    name.value = ' ​ ';
    name.fire('input');
    t.press('Create playlist');
    expect(t.host.createPlaylist).not.toHaveBeenCalled();
    expect(t.status()).toBe('Give the playlist a name before creating it.');
    expect(FakeEl.focusLog.at(-1)).toBe(name);
  });

  it('groups the visibility choice in a fieldset with a legend', async () => {
    const t = setup();
    await t.toConfirm();
    const set = t.root.querySelector('fieldset') as El;
    expect(set).not.toBeNull();
    expect((set.querySelector('legend') as El).textContent).toBe('Visibility');
    expect(set.findAll((e) => e.tag === 'input' && e.getAttribute('type') === 'radio')).toHaveLength(2);
  });
});

describe('finding tracks', () => {
  it('says "Cancelled. Nothing was created." when the visitor cancels, not a network error', async () => {
    const t = setup();
    t.host.findTracks.mockImplementation((...args: unknown[]) => {
      const signal = args[3] as AbortSignal;
      return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ status: 'failed', reason: 'network' })));
    });
    t.press('Choose albums');
    await flush();
    t.press('Find tracks');
    await flush();
    t.press('Cancel');
    await flush();
    expect(t.status()).toBe('Cancelled. Nothing was created.');
    expect(t.button('Find tracks')).toBeDefined();
  });

  it('also says it when the lookup throws after a cancel', async () => {
    const t = setup();
    t.host.findTracks.mockImplementation((...args: unknown[]) => {
      const signal = args[3] as AbortSignal;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    });
    t.press('Choose albums');
    await flush();
    t.press('Find tracks');
    await flush();
    t.press('Cancel');
    await flush();
    expect(t.status()).toBe('Cancelled. Nothing was created.');
  });

  it('keeps the same Cancel button while progress ticks, so focus and clicks are not lost', async () => {
    const t = setup();
    let progress: (done: number, total: number) => void = () => undefined;
    t.host.findTracks.mockImplementation((...args: unknown[]) => {
      progress = args[2] as typeof progress;
      return new Promise(() => undefined);
    });
    t.press('Choose albums');
    await flush();
    t.press('Find tracks');
    const cancel = t.button('Cancel') as El;
    progress(1, 3);
    progress(2, 3);
    expect(t.button('Cancel')).toBe(cancel);
    expect(t.status()).toBe('Finding tracks: 2 of 3 albums');
  });
});

describe('focus', () => {
  it('moves to the new stage after each step', async () => {
    const t = setup();
    const last = (): El | undefined => FakeEl.focusLog.at(-1);
    t.press('Choose albums');
    await flush();
    expect(last()?.textContent).toBe('1 albums chosen.');
    t.press('Find tracks');
    expect(last()).toBe(t.button('Cancel'));
    await flush();
    expect(last()?.getAttribute('id')).toBe('pl-name');
    t.press('Back');
    expect(last()?.textContent).toBe('1 albums chosen.');
    t.press('Back');
    expect(last()?.getAttribute('id')).toBe('pl-albums');
  });

  it('falls back to the status line for a stage with no control, such as choosing albums', async () => {
    const t = setup();
    t.host.planPlaylist.mockReturnValue(new Promise(() => undefined));
    t.press('Choose albums');
    expect(FakeEl.focusLog.at(-1)).toBe(t.statusEl());
  });

  it('does not take focus when the selection changes', async () => {
    const t = setup();
    t.press('Choose albums');
    await flush();
    FakeEl.focusLog = [];
    t.builder.setSelection([1, 2]);
    expect(FakeEl.focusLog).toHaveLength(0);
  });
});

describe('visibility and permission', () => {
  it('asks for public permission only when Public is chosen and is not yet allowed', async () => {
    const t = setup((v) => (v === 'public' ? 'needs-permission' : 'ready'));
    await t.toConfirm();
    expect(t.button('Create playlist')).toBeDefined();
    const pub = t.root.findAll((e) => e.getAttribute('id') === 'pl-public')[0] as El;
    pub.fire('change');
    expect(t.button('Create playlist')).toBeUndefined();
    t.press('Allow public playlists');
    await flush();
    expect(t.beforeLogin).toHaveBeenCalledWith([1]);
    expect(t.host.startLogin).toHaveBeenCalledWith({ playlist: 'public' });
    expect(t.host.createPlaylist).not.toHaveBeenCalled();
    // Back to Private: no permission step.
    (t.root.findAll((e) => e.getAttribute('id') === 'pl-private')[0] as El).fire('change');
    expect(t.button('Create playlist')).toBeDefined();
  });

  it('asks for private permission only, before looking for tracks', async () => {
    const t = setup(() => 'needs-permission');
    t.press('Choose albums');
    await flush();
    t.press('Allow playlist creation');
    await flush();
    expect(t.host.startLogin).toHaveBeenCalledWith({ playlist: 'private' });
    expect(t.host.playlistAccess).toHaveBeenCalledWith('private');
  });
});

describe('returning from Spotify', () => {
  it('offers no login step until the login has been finished', async () => {
    const t = setup(() => 'signed-out');
    t.builder.setWaiting(true);
    t.press('Choose albums');
    await flush();
    expect(t.button('Log in with Spotify')).toBeUndefined();
    expect(t.root.textContent).toContain('Finishing the Spotify login');
    t.builder.setWaiting(false);
    expect(t.button('Log in with Spotify')).toBeDefined();
  });

  it('offers to find tracks as soon as the login has settled as signed in', async () => {
    let access: Access = 'signed-out';
    const t = setup(() => access);
    t.builder.setWaiting(true);
    t.press('Choose albums');
    await flush();
    access = 'ready';
    t.builder.setWaiting(false);
    expect(t.button('Find tracks')).toBeDefined();
    expect(t.button('Log in with Spotify')).toBeUndefined();
  });
});
