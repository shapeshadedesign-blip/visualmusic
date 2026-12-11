import { h } from '../ui/dom';
import type { AlbumRecord } from './albumData';
import { coverUrl } from './cover';
import type { AppleResolver, LookupResult } from './itunes';
import type { PlatformPreference } from './preference';
import {
  PLATFORMS, chooseOpen, choosePlayback, embedSpec, platformById, validUpc,
  type AppleLookup, type PlatformId,
} from './platforms';

export interface DockAlbum {
  record: AlbumRecord;
  artistName: string | null;
  /** Family colour of the artist, for the accent dot. */
  colour: string | null;
}

export interface DockDeps {
  pref: PlatformPreference;
  apple: AppleResolver;
  /** The element that should take focus when the dock closes (usually the album row that opened it). */
  restoreTarget(album: number): HTMLElement | null;
  /** The dock changed size or visibility; panels and labels may need to re-measure. */
  onLayout(): void;
  /** The dock was closed, by any route. */
  onClosed(): void;
}

let dockCount = 0;

/**
 * The listen dock: album details, the platform chooser, Open and Play here. Nothing is requested from another
 * site until the dock opens (cover art) and Play here is pressed (the player). Text from the data goes in with
 * textContent, ids are validated before they reach a URL.
 */
export class Dock {
  readonly el: HTMLElement;
  private readonly body: HTMLElement;
  private readonly title: HTMLElement;
  private readonly meta: HTMLElement;
  private readonly coverBox: HTMLElement;
  private readonly chooser: HTMLElement;
  private readonly actions: HTMLElement;
  private readonly player: HTMLElement;
  private readonly note: HTMLElement;
  private readonly toggle: HTMLButtonElement;
  private album: DockAlbum | null = null;
  private lookup: AppleLookup = undefined;
  private busy = false;
  /** The visitor pressed Change platform: the chooser is shown again although a platform is already saved. */
  private changing = false;
  private message: string | null = null;
  private frame: HTMLIFrameElement | null = null;
  private token = 0;

  constructor(private readonly deps: DockDeps) {
    const id = `dock-${++dockCount}`;
    this.title = h('h3', { class: 'dock-title', tabindex: -1, id: `${id}-title` });
    this.meta = h('p', { class: 'dock-meta' });
    this.coverBox = h('div', { class: 'cover', 'aria-hidden': 'true' });
    this.chooser = h('div', { class: 'dock-choose' });
    this.actions = h('div', { class: 'dock-actions' });
    this.player = h('div', { class: 'dock-player' });
    this.note = h('p', { class: 'dock-note', role: 'status' });
    this.body = h('div', { class: 'dock-body', id: `${id}-body` }, h('div', { class: 'dock-info' }, this.coverBox, h('div', { class: 'dock-text' }, this.title, this.meta)), this.chooser, this.actions, this.player, this.note);

    this.toggle = h('button', { type: 'button', class: 'icon-button', 'aria-expanded': 'true', 'aria-controls': this.body.id, text: 'Hide' });
    this.toggle.addEventListener('click', () => this.setExpanded(this.toggle.getAttribute('aria-expanded') !== 'true'));
    const close = h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close the listen dock', text: 'Close' });
    close.addEventListener('click', () => this.close());
    this.el = h('section', { class: 'panel dock', 'aria-labelledby': this.title.id, hidden: true }, h('div', { class: 'panel-head' }, h('span', { class: 'panel-title', text: 'Listen' }), h('span', { class: 'head-actions' }, this.toggle, close)), this.body);

    deps.pref.onChange(() => {
      if (!this.album) return;
      // A different platform means a different player: drop the old one rather than leave it playing, and
      // invalidate any lookup in flight so its result cannot open a player or a message for the old choice.
      this.token++;
      this.busy = false;
      this.dropFrame();
      this.lookup = this.peekLookup(this.album);
      this.message = null;
      this.renderBody();
    });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  /** Index of the album shown, or null when closed. */
  get current(): number | null {
    return this.isOpen && this.album ? this.album.record.index : null;
  }

  open(album: DockAlbum): void {
    this.token++;
    this.dropFrame();
    this.album = album;
    this.changing = false;
    this.lookup = this.peekLookup(album);
    this.busy = false;
    this.message = null;
    this.el.hidden = false;
    this.setExpanded(true, false);
    this.renderInfo();
    this.renderBody();
    this.title.focus({ preventScroll: true });
    this.deps.onLayout();
  }

  /** Updates the artist line and the Open or Search link, for example when names finish loading. */
  setArtistName(name: string | null): void {
    if (!this.album || this.album.artistName === name) return;
    this.album = { ...this.album, artistName: name };
    this.renderInfo(false);
    this.refreshOpenLink(this.album);
  }

  private peekLookup(album: DockAlbum): AppleLookup {
    const upc = validUpc(album.record.upc);
    return upc === null ? undefined : this.deps.apple.peek(upc);
  }

  /** Only the link's address changes: the same elements stay, so a loaded player keeps playing and focus stays where it was. */
  private refreshOpenLink(a: DockAlbum): void {
    const chosen = this.deps.pref.get();
    if (chosen === null) return;
    const open = chooseOpen(a.record, chosen, a.artistName, this.lookup);
    if (open.kind === 'lookup') return;
    this.actions.querySelector<HTMLElement>('a[data-action="open"]')?.setAttribute('href', open.url);
  }

  close(): void {
    if (!this.isOpen) return;
    const index = this.album?.record.index ?? -1;
    this.token++;
    this.dropFrame();
    this.coverBox.replaceChildren();
    this.el.hidden = true;
    this.album = null;
    this.deps.onClosed();
    this.deps.restoreTarget(index)?.focus({ preventScroll: true });
    this.deps.onLayout();
  }

  private setExpanded(open: boolean, notify = true): void {
    this.toggle.setAttribute('aria-expanded', String(open));
    this.toggle.textContent = open ? 'Hide' : 'Show';
    this.toggle.setAttribute('aria-label', open ? 'Hide the listen dock contents' : 'Show the listen dock contents');
    this.body.hidden = !open;
    if (notify) this.deps.onLayout();
  }

  private dropFrame(): void {
    // Removing the frame ends playback and any requests it still had open.
    this.frame?.remove();
    this.frame = null;
  }

  private renderInfo(withCover = true): void {
    const a = this.album;
    if (!a) return;
    const r = a.record;
    this.title.textContent = r.title;
    const parts: (Node | string)[] = [];
    if (a.colour) parts.push(h('span', { class: 'dot', style: `background:${a.colour}`, 'aria-hidden': 'true' }));
    parts.push(h('span', { text: [a.artistName, r.year === null ? null : String(r.year)].filter(Boolean).join(', ') || 'Year unknown' }));
    this.meta.replaceChildren(...parts);
    if (withCover) this.renderCover(r);
  }

  /** The cover is requested here, once per opened album, and only from the Cover Art Archive. */
  private renderCover(r: AlbumRecord): void {
    const url = coverUrl(r.mbid);
    const note = h('span', { class: 'cover-note', text: url === null ? 'No cover' : 'Loading' });
    this.coverBox.dataset.state = url === null ? 'missing' : 'loading';
    this.coverBox.replaceChildren(note);
    if (url === null) return;
    const img = h('img', { class: 'cover-img', alt: '', width: 84, height: 84, referrerpolicy: 'no-referrer', decoding: 'async', loading: 'lazy' });
    img.addEventListener('load', () => {
      this.coverBox.dataset.state = 'loaded';
      note.remove();
    });
    img.addEventListener('error', () => {
      this.coverBox.dataset.state = 'missing';
      note.textContent = 'No cover';
      img.remove();
    });
    this.coverBox.append(img);
    img.src = url;
  }

  private renderBody(): void {
    const a = this.album;
    if (!a) return;
    const chosen = this.deps.pref.get();
    const choosing = chosen === null || this.changing;
    this.chooser.hidden = !choosing;
    this.actions.hidden = choosing;
    this.player.hidden = choosing;
    if (chosen === null || choosing) {
      this.renderChooser();
      this.note.textContent = '';
      return;
    }
    this.chooser.replaceChildren();
    this.renderActions(chosen);
    if (!this.frame) this.renderPlaceholder(chosen);
    this.note.textContent = this.message ?? '';
  }

  private renderChooser(): void {
    const buttons = PLATFORMS.map((p) => {
      const b = h('button', { type: 'button', class: 'choice', text: p.name });
      b.addEventListener('click', () => {
        this.changing = false;
        this.deps.pref.set(p.id);
        this.renderBody();
      });
      return b;
    });
    this.chooser.replaceChildren(
      h('p', { class: 'dock-ask', id: `${this.body.id}-ask`, text: 'Where do you listen?' }),
      h('div', { class: 'choices', role: 'group', 'aria-labelledby': `${this.body.id}-ask` }, ...buttons),
      h('p', { class: 'note', text: 'Open and Play here use it. It is saved in this browser only, and you can change it here with Change platform.' }),
    );
  }

  private renderActions(chosen: PlatformId): void {
    const a = this.album;
    if (!a) return;
    const name = platformById(chosen).name;
    const open = chooseOpen(a.record, chosen, a.artistName, this.lookup);
    let openEl: HTMLElement;
    if (open.kind === 'lookup') {
      const b = h('button', { type: 'button', class: 'btn', text: this.busy ? 'Looking up' : `Open in ${name}`, 'aria-disabled': this.busy ? 'true' : undefined });
      b.addEventListener('click', () => void this.openAfterLookup(open.upc));
      openEl = b;
    } else {
      const label = open.kind === 'link' ? `Open in ${platformById(open.platform).name}` : `Search in ${platformById(open.platform).name}`;
      openEl = h('a', { class: 'btn', href: open.url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${label}, opens in a new tab`, 'data-action': 'open', text: label });
    }
    const play = h('button', { type: 'button', class: 'btn primary', text: 'Play here', 'aria-disabled': this.busy || this.frame ? 'true' : undefined, 'data-action': 'play' });
    play.addEventListener('click', () => void this.playHere());
    const change = h('button', { type: 'button', class: 'link-button', text: 'Change platform', 'data-action': 'change' });
    change.addEventListener('click', () => {
      this.changing = true;
      this.renderBody();
    });
    this.actions.replaceChildren(openEl, play, change);
  }

  private renderPlaceholder(chosen: PlatformId): void {
    const a = this.album;
    if (!a) return;
    const pb = choosePlayback(a.record, chosen, this.lookup);
    const name = platformById(chosen).name;
    let text: string;
    if (pb.kind === 'lookup') {
      text = `Play here first asks Apple's iTunes lookup (itunes.apple.com) for this album using its barcode, then loads the player from embed.music.apple.com. Apple may set cookies.`;
    } else if (pb.kind === 'embed') {
      const p = platformById(pb.platform);
      const cookies = `This contacts ${p.embedHost}, which may set cookies.`;
      text = pb.fallback
        ? `The data has no ${name} link for this album, so Play here would use ${p.name} instead. ${cookies}`
        : `Play here loads the ${p.name} player. ${cookies}`;
    } else {
      text = `No player link is known for this album. Search in ${name} instead.`;
    }
    this.player.replaceChildren(h('p', { class: 'placeholder', text }));
  }

  private async lookupApple(upc: string): Promise<LookupResult> {
    const token = this.token;
    this.busy = true;
    this.message = 'Looking up the album in Apple Music';
    this.renderBody();
    const res = await this.deps.apple.lookup(upc);
    if (token !== this.token) return res;
    this.busy = false;
    if (res.status === 'found') this.lookup = res.id;
    else if (res.status === 'none') this.lookup = null;
    return res;
  }

  private async openAfterLookup(upc: string): Promise<void> {
    if (this.busy) return;
    const token = this.token;
    const res = await this.lookupApple(upc);
    if (token !== this.token) return;
    this.message = this.lookupMessage(res, 'Press Open in Apple Music to continue.');
    this.renderBody();
    // A browser may block a new tab opened after a network wait, so the visitor presses the now-direct link.
    if (res.status === 'found') this.actions.querySelector<HTMLElement>('[data-action="open"]')?.focus({ preventScroll: true });
  }

  private lookupMessage(res: LookupResult, onFound: string): string {
    if (res.status === 'found') return `Found it in Apple Music by its barcode. ${onFound}`;
    if (res.status === 'none') return 'Apple Music has no match for this barcode.';
    if (res.reason === 'rate') {
      const s = Math.max(1, Math.ceil((res.retryAfterMs ?? 60_000) / 1000));
      return `Too many Apple lookups just now. Try again in about ${s} seconds.`;
    }
    return 'The Apple Music lookup did not answer. Try again.';
  }

  private async playHere(): Promise<void> {
    const a = this.album;
    const chosen = this.deps.pref.get();
    if (!a || chosen === null || this.busy || this.frame) return;
    const token = this.token;
    let pb = choosePlayback(a.record, chosen, this.lookup);
    if (pb.kind === 'lookup') {
      const res = await this.lookupApple(pb.upc);
      if (token !== this.token) return;
      if (res.status === 'error') {
        this.message = this.lookupMessage(res, '');
        this.renderBody();
        return;
      }
      pb = choosePlayback(a.record, chosen, this.lookup);
      this.message = res.status === 'none' ? 'Apple Music has no match for this barcode.' : null;
    }
    if (pb.kind !== 'embed') {
      this.renderBody();
      return;
    }
    const spec = embedSpec(pb.platform, pb.id);
    if (spec === null) {
      this.message = 'That album id was not valid, so no player was loaded.';
      this.renderBody();
      return;
    }
    const p = platformById(pb.platform);
    // sandbox and allow are set before src so the frame never loads without them. YouTube answers error 153
    // when no referrer is sent (checked), so the frame gets the browser default: the origin only, cross-site.
    const frame = h('iframe', {
      class: 'embed', title: `${a.record.title}, ${p.name} player`, sandbox: spec.sandbox, allow: spec.allow,
      referrerpolicy: 'strict-origin-when-cross-origin', height: spec.height, src: spec.url,
    });
    this.frame = frame;
    this.player.replaceChildren(frame);
    if (pb.fallback) this.message = `Playing from ${p.name}, because the data has no ${platformById(chosen).name} link for this album.`;
    this.renderBody();
  }
}
