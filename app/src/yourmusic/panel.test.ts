import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportProgress } from '../you/types';
import type { PanelActions, PanelData } from './panel';
import { initialPanelState, reducePanel, type PanelEvent, type PanelState } from './panelState';

// The tests run in node, so the panel's `h` helper is replaced by a minimal element tree (as in listen/dock.test.ts):
// enough to build the dialog, press its buttons, send Escape and look at text, visibility and focus.
const { FakeEl, h } = vi.hoisted(() => {
  type Node = FakeEl | string;
  type Listener = (e: Record<string, unknown>) => void;
  class FakeEl {
    static focusLog: FakeEl[] = [];
    static onFocus: ((e: FakeEl) => void) | null = null;
    readonly attrs = new Map<string, string>();
    readonly listeners = new Map<string, Listener[]>();
    children: Node[] = [];
    parent: FakeEl | null = null;
    className = '';
    checked = false;
    disabled = false;
    value = '';
    isConnected = true;
    readonly classes = new Set<string>();
    readonly classList = { toggle: (c: string, on: boolean) => void (on ? this.classes.add(c) : this.classes.delete(c)) };
    constructor(readonly tag: string) {}
    get hidden(): boolean { return this.attrs.has('hidden'); }
    set hidden(v: boolean) { if (v) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); }
    get textContent(): string { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
    set textContent(v: string) { this.replaceChildren(v); }
    setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
    getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
    hasAttribute(k: string): boolean { return this.attrs.has(k); }
    removeAttribute(k: string): void { this.attrs.delete(k); }
    addEventListener(type: string, fn: Listener): void { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
    fire(type: string, e: Record<string, unknown> = {}): void { this.listeners.get(type)?.forEach((fn) => fn({ preventDefault: () => undefined, stopPropagation: () => undefined, ...e })); }
    click(): void { this.fire('click'); }
    focus(): void { FakeEl.focusLog.push(this); FakeEl.onFocus?.(this); }
    append(...nodes: Node[]): void { for (const n of nodes) { if (typeof n !== 'string') n.parent = this; this.children.push(n); } }
    replaceChildren(...nodes: Node[]): void { for (const c of this.children) if (typeof c !== 'string') c.parent = null; this.children = []; this.append(...nodes); }
    contains(other: unknown): boolean { return other === this || this.children.some((c) => typeof c !== 'string' && c.contains(other)); }
    findAll(pred: (el: FakeEl) => boolean): FakeEl[] { return this.children.flatMap((c) => (typeof c === 'string' ? [] : [...(pred(c) ? [c] : []), ...c.findAll(pred)])); }
    querySelector<T = FakeEl>(sel: string): T | null { return (this.findAll((el) => el.tag === sel)[0] ?? null) as T | null; }
    // Dialog behaviour: show() opens it, close() closes it and fires `close`.
    show(): void { this.attrs.set('open', ''); }
    close(): void { if (this.attrs.delete('open')) this.fire('close'); }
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
vi.mock('./panel.css', () => ({}));

const { YourMusicPanel } = await import('./panel');

type Fake = InstanceType<typeof FakeEl>;
const el = (p: { el: unknown }): Fake => p.el as Fake;
const buttons = (root: Fake, text: string): Fake[] => root.findAll((e) => e.tag === 'button' && e.textContent === text);
const button = (root: Fake, text: string): Fake => buttons(root, text)[0] as Fake;
const visible = (e: Fake | null): boolean => e !== null && !e.hidden;

const progress = (over: Partial<ImportProgress> = {}): ImportProgress => ({ bytes: 5 * 1024 * 1024, bytesTotal: 20 * 1024 * 1024, files: 1, filesTotal: 4, plays: 321, ...over });
const data = (over: Partial<PanelData> = {}): PanelData => ({
  summary: { headline: '10 plays by 3 artists on the map', matched: '80% of your plays are for artists on the map.', rows: [{ label: 'Plays on the map', value: '10 of 12' }], warnings: ['A warning as given.'], skipped: null, ambiguous: null, viaAlias: null },
  originNote: 'Read in this browser just now.',
  coverage: 'The map has about 26,700 artists.',
  topGenres: [{ node: 1, name: 'punk', value: '9 plays' }],
  topArtists: [{ node: 2, name: 'Ann', value: '7 plays' }],
  unmatched: [{ name: 'Nobody Known', plays: '3 plays' }],
  ...over,
});

let active: Fake | null;
let actions: { [K in keyof PanelActions]: ReturnType<typeof vi.fn> };
let layouts: number;
let panel: InstanceType<typeof YourMusicPanel>;
let state: PanelState;
let opener: Fake;

const send = (events: PanelEvent[], d: PanelData | null = null, layer = false): void => {
  state = events.reduce(reducePanel, state);
  panel.update(state, d, layer);
};

beforeEach(() => {
  FakeEl.focusLog.length = 0;
  active = null;
  layouts = 0;
  state = initialPanelState;
  actions = { chooseFiles: vi.fn(), folderDropped: vi.fn(), pasteList: vi.fn(), cancel: vi.fn(), reopenImport: vi.fn(), backToSummary: vi.fn(), setLayer: vi.fn(), setRemember: vi.fn(), deleteData: vi.fn(), pick: vi.fn() };
  panel = new YourMusicPanel({ actions: actions as unknown as PanelActions, onLayout: () => void layouts++, activeElement: () => active as unknown as Element | null });
  opener = h('button') as Fake;
  // focus() on a fake moves `active`, which is what the panel is told is focused.
  FakeEl.onFocus = (e) => void (active = e);
});

describe('opening and closing', () => {
  it('opens non-modal with focus on the first action, and puts focus back on the opener when closed', () => {
    panel.open(opener as unknown as HTMLElement);
    expect(panel.isOpen).toBe(true);
    expect(active).toBe(button(el(panel), 'Choose files'));
    panel.close();
    expect(panel.isOpen).toBe(false);
    expect(active).toBe(opener);
  });

  it('closes on Escape, handles the key itself so the map does not also act on it, and returns focus', () => {
    panel.open(opener as unknown as HTMLElement);
    const e = { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() };
    el(panel).fire('keydown', e);
    expect(panel.isOpen).toBe(false);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(e.stopPropagation).toHaveBeenCalled();
    expect(active).toBe(opener);
  });

  it('ignores other keys, and tells the page about layout changes so map labels keep clear of it', () => {
    panel.open(opener as unknown as HTMLElement);
    const e = { key: 'a', preventDefault: vi.fn(), stopPropagation: vi.fn() };
    el(panel).fire('keydown', e);
    expect(panel.isOpen).toBe(true);
    expect(e.stopPropagation).not.toHaveBeenCalled();
    panel.close();
    expect(layouts).toBeGreaterThanOrEqual(2);
  });

  it('is labelled by its title', () => {
    expect(el(panel).getAttribute('aria-labelledby')).toBe('you-title');
    expect(el(panel).findAll((e) => e.getAttribute('id') === 'you-title')[0]?.textContent).toBe('Your music');
  });
});

describe('the three phases', () => {
  it('shows only the import form at first, with the privacy promise, the three ways in and the export steps', () => {
    const root = el(panel);
    const text = root.textContent;
    expect(text).toContain('Nothing is uploaded.');
    for (const t of ['Choose files', 'Read this list', 'Spotify', 'Apple Music', 'Tidal', 'privacy.apple.com', 'Exports can take days to arrive']) expect(text).toContain(t);
    expect(visible(root.findAll((e) => e.className === 'you-import')[0] as Fake)).toBe(true);
    expect(visible(root.findAll((e) => e.className === 'you-importing')[0] as Fake)).toBe(false);
    expect(visible(root.findAll((e) => e.className === 'you-summary')[0] as Fake)).toBe(false);
  });

  it('hands pasted text to the importer', () => {
    const box = el(panel).findAll((e) => e.tag === 'textarea')[0] as Fake;
    box.value = 'Ann\nBo';
    button(el(panel), 'Read this list').click();
    expect(actions.pasteList).toHaveBeenCalledWith('Ann\nBo');
  });

  it('shows progress while importing, offers Cancel, and moves focus there when it was inside the panel', () => {
    panel.open(opener as unknown as HTMLElement);
    send([{ type: 'import-started' }, { type: 'progress', progress: progress() }]);
    const root = el(panel);
    expect(visible(root.findAll((e) => e.className === 'you-importing')[0] as Fake)).toBe(true);
    expect(root.findAll((e) => e.tag === 'progress')[0]?.getAttribute('value')).toBe('0.2500');
    expect(root.textContent).toContain('5 of 20 MB, file 2 of 4, 321 plays counted');
    expect(active).toBe(button(root, 'Cancel'));
    button(root, 'Cancel').click();
    expect(actions.cancel).toHaveBeenCalledTimes(1);
  });

  it('keeps the screen-reader status to the file, so progress ticks do not chatter', () => {
    send([{ type: 'import-started' }, { type: 'progress', progress: progress() }]);
    const status = el(panel).findAll((e) => e.getAttribute('role') === 'status' && e.className === 'you-status')[0] as Fake;
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('Reading file 2 of 4.');
    send([{ type: 'progress', progress: progress({ bytes: 9 * 1024 * 1024, plays: 999 }) }]);
    expect(status.textContent).toBe('Reading file 2 of 4.');
    send([{ type: 'progress', progress: progress({ files: 2 }) }]);
    expect(status.textContent).toBe('Reading file 3 of 4.');
  });

  it('does not take focus from elsewhere on the page when the phase changes', () => {
    panel.open(opener as unknown as HTMLElement);
    active = opener;
    FakeEl.focusLog.length = 0;
    send([{ type: 'import-started' }]);
    expect(FakeEl.focusLog).toHaveLength(0);
  });

  it('shows the summary with the share matched, warnings as given, and the coverage note', () => {
    send([{ type: 'import-started' }, { type: 'import-finished' }], data());
    const text = el(panel).textContent;
    for (const t of ['10 plays by 3 artists on the map', '80% of your plays are for artists on the map.', 'A warning as given.', 'The map has about 26,700 artists.', 'Your top genres', 'Your top artists', 'Remember on this device', 'Delete my data', 'Not on the map yet (1)', 'Nobody Known']) expect(text).toContain(t);
  });

  it('says the unmatched list is not saved when there is none (data loaded from this device)', () => {
    send([{ type: 'restored' }], data({ unmatched: [] }));
    const text = el(panel).textContent;
    expect(text).not.toContain('Not on the map yet');
    expect(text).toContain('not saved');
  });

  it('selects a top artist or genre on click', () => {
    send([{ type: 'import-started' }, { type: 'import-finished' }], data());
    button(el(panel), 'Ann7 plays').click();
    button(el(panel), 'punk9 plays').click();
    expect(actions.pick.mock.calls).toEqual([[2], [1]]);
  });

  it('shows a notice for a failure and keeps the form', () => {
    send([{ type: 'import-started' }, { type: 'import-failed', code: 'no-data', message: '' }]);
    const notice = el(panel).findAll((e) => e.getAttribute('role') === 'status' && e.className.startsWith('you-notice'))[0] as Fake;
    expect(visible(notice)).toBe(true);
    expect(notice.className).toBe('you-notice info');
    expect(notice.textContent).toContain('Looked for');
  });
});

describe('remember, layer and delete', () => {
  const loaded = (extra: PanelEvent[] = []): void => send([{ type: 'import-started' }, { type: 'import-finished' }, ...extra], data());
  const remember = (): Fake => el(panel).findAll((e) => e.getAttribute('id') === 'you-remember')[0] as Fake;
  const rememberRow = (): Fake => el(panel).findAll((e) => e.className === 'you-remember')[0] as Fake;

  it('has "Remember on this device" off by default and asks for it only when ticked', () => {
    loaded();
    expect(remember().checked).toBe(false);
    remember().checked = true;
    remember().fire('change');
    expect(actions.setRemember).toHaveBeenCalledWith(true);
  });

  it('shows the box ticked once saved or restored, and disabled while saving', () => {
    loaded([{ type: 'remember-requested', on: true }]);
    expect(remember().checked).toBe(true);
    expect(remember().disabled).toBe(true);
    send([{ type: 'remember-result', ok: true }], data());
    expect(remember().disabled).toBe(false);
    expect(el(panel).textContent).toContain('Saved on this device.');
  });

  it('hides the remember option when storage is unavailable', () => {
    loaded([{ type: 'storage-unavailable' }]);
    expect(visible(rememberRow())).toBe(false);
  });

  it('forwards the layer toggle, importing again and delete', () => {
    loaded();
    const layer = el(panel).findAll((e) => e.getAttribute('id') === 'you-layer')[0] as Fake;
    layer.checked = true;
    layer.fire('change');
    expect(actions.setLayer).toHaveBeenCalledWith(true);
    button(el(panel), 'Import different files').click();
    button(el(panel), 'Delete my data').click();
    expect(actions.reopenImport).toHaveBeenCalled();
    expect(actions.deleteData).toHaveBeenCalled();
  });

  it('reflects the layer state it is given', () => {
    send([{ type: 'import-started' }, { type: 'import-finished' }], data(), true);
    expect((el(panel).findAll((e) => e.getAttribute('id') === 'you-layer')[0] as Fake).checked).toBe(true);
  });

  it('keeps the summary content (and an opened list) while only the remember state changes', () => {
    const d = data();
    send([{ type: 'import-started' }, { type: 'import-finished' }], d);
    const before = el(panel).findAll((e) => e.className === 'you-summary-body')[0]?.children[0];
    send([{ type: 'remember-requested', on: true }], d);
    expect(el(panel).findAll((e) => e.className === 'you-summary-body')[0]?.children[0]).toBe(before);
  });
});
