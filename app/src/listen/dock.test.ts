import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlbumRecord } from './albumData';
import type { AppleResolver, LookupResult } from './itunes';
import { PlatformPreference } from './preference';

// The tests run in node, so the dock's `h` helper is replaced by a minimal element tree: just enough to build
// the dock, click its buttons and look at links, players and focus.
const { FakeEl, h } = vi.hoisted(() => {
  type Node = FakeEl | string;
  class FakeEl {
    static focusLog: FakeEl[] = [];
    readonly attrs = new Map<string, string>();
    readonly listeners = new Map<string, Array<() => void>>();
    readonly dataset: Record<string, string> = {};
    children: Node[] = [];
    parent: FakeEl | null = null;
    className = '';
    constructor(readonly tag: string) {}
    get hidden(): boolean { return this.attrs.has('hidden'); }
    set hidden(v: boolean) { if (v) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); }
    get textContent(): string { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
    set textContent(v: string) { this.replaceChildren(v); }
    setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
    getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
    removeAttribute(k: string): void { this.attrs.delete(k); }
    addEventListener(type: string, fn: () => void): void { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
    click(): void { this.listeners.get('click')?.forEach((fn) => fn()); }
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
    remove(): void {
      if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
      this.parent = null;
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
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children) if (c) el.append(c);
    return el;
  }
  return { FakeEl, h };
});
vi.mock('../ui/dom', () => ({ h }));

const { Dock } = await import('./dock');

const SPOTIFY = '1tz56fpDq8Smnksv0ABmCP';
const record = (over: Partial<AlbumRecord> = {}): AlbumRecord => ({
  index: 0, mbid: '5c3f424a-f1be-4f97-9aee-ce31e83856b7', title: 'Rubber Soul', year: 1965, upc: null, spotify: null, apple: null, tidal: null, youtube: null, ...over,
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
/** Lets the pending promise chains in the dock settle. */
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function setup(platform: 'apple' | 'spotify' | 'tidal') {
  const pending = deferred<LookupResult>();
  const apple = { peek: () => undefined, lookup: vi.fn(() => pending.promise) } as unknown as AppleResolver;
  const pref = new PlatformPreference(null);
  pref.set(platform);
  const dock = new Dock({ pref, apple, restoreTarget: () => null, onLayout: () => undefined, onClosed: () => undefined });
  const el = dock.el as unknown as InstanceType<typeof FakeEl>;
  const byText = (text: string) => el.findAll((e) => e.tag === 'button' && e.textContent === text)[0] as InstanceType<typeof FakeEl>;
  return { dock, el, pref, pending, apple, byText, note: () => (el.querySelector('p') && el.findAll((e) => e.className === 'dock-note')[0]?.textContent) ?? '' };
}

beforeEach(() => {
  FakeEl.focusLog.length = 0;
});

describe('Dock when the platform changes during an Apple lookup', () => {
  const withBarcode = record({ upc: '028942715523' });

  it('loads the Apple player when the platform stays the same (the control case)', async () => {
    const t = setup('apple');
    t.dock.open({ record: withBarcode, artistName: null, colour: null });
    t.byText('Play here').click();
    t.pending.resolve({ status: 'found', id: '6812041311' });
    await flush();
    expect(t.el.querySelector('iframe')?.getAttribute('src')).toBe('https://embed.music.apple.com/us/album/6812041311');
  });

  it('loads no Apple player after Play here when another platform was chosen while the lookup ran', async () => {
    const t = setup('apple');
    t.dock.open({ record: withBarcode, artistName: null, colour: null });
    t.byText('Play here').click();
    t.pref.set('spotify');
    t.pending.resolve({ status: 'found', id: '6812041311' });
    await flush();
    expect(t.el.querySelector('iframe')).toBeNull();
    expect(t.note()).toBe('');
  });

  it('shows no Apple message after Open when another platform was chosen while the lookup ran, and the buttons work again', async () => {
    const t = setup('apple');
    t.dock.open({ record: withBarcode, artistName: null, colour: null });
    t.byText('Open in Apple Music').click();
    t.pref.set('spotify');
    t.pending.resolve({ status: 'found', id: '6812041311' });
    await flush();
    expect(t.note()).toBe('');
    expect(t.el.querySelector('a[data-action="open"]')?.getAttribute('href')).toContain('https://open.spotify.com/search/');
    expect(t.el.querySelector('[data-action="play"]')?.getAttribute('aria-disabled')).toBeNull();
  });
});

describe('Dock.setArtistName', () => {
  /** Apple chosen, no Apple id and no barcode: Open is a search link, and Play here falls back to the Spotify player. */
  const searchOnly = record({ spotify: SPOTIFY });

  it('puts the artist into the Search link of an album opened before the names loaded', () => {
    const t = setup('apple');
    t.dock.open({ record: searchOnly, artistName: null, colour: null });
    const link = t.el.querySelector('a[data-action="open"]');
    expect(link?.getAttribute('href')).toBe('https://music.apple.com/search?term=Rubber%20Soul');
    t.dock.setArtistName('The Beatles');
    expect(link?.getAttribute('href')).toBe('https://music.apple.com/search?term=The%20Beatles%20Rubber%20Soul');
  });

  it('keeps a loaded player and leaves focus where it was', async () => {
    const t = setup('apple');
    t.dock.open({ record: searchOnly, artistName: null, colour: null });
    t.byText('Play here').click();
    await flush();
    const player = t.el.querySelector('iframe');
    expect(player).not.toBeNull();
    const focusCalls = FakeEl.focusLog.length;
    t.dock.setArtistName('The Beatles');
    expect(t.el.querySelector('iframe')).toBe(player);
    expect(FakeEl.focusLog).toHaveLength(focusCalls);
    expect(t.el.querySelector('a[data-action="open"]')?.getAttribute('href')).toContain('The%20Beatles');
  });

  it('leaves a direct link unchanged', () => {
    const t = setup('spotify');
    t.dock.open({ record: searchOnly, artistName: null, colour: null });
    t.dock.setArtistName('The Beatles');
    expect(t.el.querySelector('a[data-action="open"]')?.getAttribute('href')).toBe(`https://open.spotify.com/album/${SPOTIFY}`);
  });
});

describe('Dock platform choice', () => {
  const actionsHidden = (t: ReturnType<typeof setup>) => Boolean(t.el.findAll((e) => e.className === 'dock-actions')[0]?.hidden);
  const choices = (t: ReturnType<typeof setup>) => t.el.findAll((e) => e.tag === 'button' && e.className === 'choice').map((e) => e.textContent);

  it('offers the choice again from Change platform, and goes back to the actions once one is picked', () => {
    const t = setup('spotify');
    t.dock.open({ record: record({ spotify: SPOTIFY }), artistName: null, colour: null });
    expect(choices(t)).toEqual([]);
    t.byText('Change platform').click();
    expect(choices(t)).toContain('Tidal');
    expect(actionsHidden(t)).toBe(true);
    t.byText('Tidal').click();
    expect(t.pref.get()).toBe('tidal');
    expect(choices(t)).toEqual([]);
    expect(actionsHidden(t)).toBe(false);
  });

  it('returns to the actions when the same platform is picked again', () => {
    const t = setup('spotify');
    t.dock.open({ record: record({ spotify: SPOTIFY }), artistName: null, colour: null });
    t.byText('Change platform').click();
    t.byText('Spotify').click();
    expect(actionsHidden(t)).toBe(false);
  });

  it('shows the actions, not the chooser, when another album is opened after Change platform was pressed', () => {
    const t = setup('spotify');
    t.dock.open({ record: record({ spotify: SPOTIFY }), artistName: null, colour: null });
    t.byText('Change platform').click();
    t.dock.open({ record: record({ index: 1, spotify: SPOTIFY }), artistName: null, colour: null });
    expect(actionsHidden(t)).toBe(false);
  });
});
