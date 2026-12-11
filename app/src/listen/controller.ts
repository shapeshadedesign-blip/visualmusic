import { neighboursOf, type Graph } from '../data/graph';
import type { LabelStore } from '../data/labels';
import { KIND_ARTIST } from '../data/types';
import { h } from '../ui/dom';
import { albumRecord, albumsOfArtist, albumsOfGenre, artistSlots, hasArtistSlot, ownerNodes, type AlbumData } from './albumData';
import { CoverLayer, type CoverItem } from './coverLayer';
import { Dock } from './dock';
import { AppleResolver } from './itunes';
import { loadAlbums, type AlbumsLoad } from './loadAlbums';
import type { PlatformPreference } from './preference';
import { hasAnyId } from './platforms';
import { RateLimiter } from './rateLimiter';
import { topAlbumsOfGenre, TOP_ALBUMS, type TopAlbum } from './topAlbums';

/** The lazily loaded half of the listening feature: album lists in the selection panel and the listen dock. */
export interface ListenDeps {
  graph: Graph;
  names: LabelStore;
  pref: PlatformPreference;
  /** Where the album list goes (inside the selection panel). */
  slot: HTMLElement;
  /** Where the dock goes (the left column, above the time scrubber). */
  dockParent: HTMLElement;
  familyColour(node: number): string;
  /** Select and highlight an artist on the map (the artist of the album just opened). */
  onPickArtist(node: number): void;
  onLayout(): void;
  /** The page the album covers on the map are laid over (the map's stage). */
  overlay: HTMLElement;
  /** Screen position in css pixels of a node, and whether it is in front of the camera. */
  project(node: number, out: { x: number; y: number }): boolean;
  /** Calls `fn` whenever the map view moves. */
  onView(fn: () => void): void;
  /** Rectangles of the interface panels in page coordinates; covers are kept out from under them. */
  avoid?(): readonly { x0: number; y0: number; x1: number; y1: number }[];
}

export interface ListenController {
  show(node: number | null): void;
  /** Closes the dock if it is open; true when it did. */
  closeDock(): boolean;
}

export type StartResult = { status: 'ready'; controller: ListenController } | Exclude<AlbumsLoad, { status: 'ready' }>;

// iTunes allows about 20 calls a minute; stay well under it.
const LOOKUPS_PER_MINUTE = 12;

export async function startListening(base: string, deps: ListenDeps): Promise<StartResult> {
  const loaded = await loadAlbums(base, deps.graph.manifest);
  if (loaded.status !== 'ready') return loaded;
  return { status: 'ready', controller: new Controller(deps, loaded.data) };
}

class Controller implements ListenController {
  private readonly dock: Dock;
  private node: number | null = null;
  /** Artist node credited for the album in the dock. */
  private dockOwner: number | null = null;
  /** Artist nodes that have a genre edge to the current genre, to credit the right artist of a shared album. */
  private genreArtists: Set<number> | null = null;
  private readonly covers: CoverLayer;
  /** Whether the selected genre's top albums are shown as covers on the map. On by default; kept for the session. */
  private coversOn = true;

  constructor(private readonly deps: ListenDeps, private readonly data: AlbumData) {
    // A cover opens the album in the dock and leaves the selection alone, so the genre's covers stay in view.
    this.covers = new CoverLayer(deps.overlay, deps.project, (album, owner) => this.openAlbum(album, owner, false), () => deps.avoid?.() ?? []);
    deps.onView(() => this.covers.invalidate());
    const apple = new AppleResolver({
      fetch: window.fetch.bind(window),
      limiter: new RateLimiter(LOOKUPS_PER_MINUTE, 60_000),
      session: sessionStore(),
    });
    this.dock = new Dock({
      pref: deps.pref,
      apple,
      restoreTarget: (album) => deps.slot.querySelector<HTMLElement>(`[data-album="${album}"]`),
      onLayout: () => deps.onLayout(),
      onClosed: () => this.markActive(),
    });
    deps.dockParent.append(this.dock.el);
    deps.names.onChange(() => {
      this.render();
      if (this.dock.current !== null && this.dockOwner !== null) this.dock.setArtistName(deps.names.name(this.dockOwner));
    });
  }

  show(node: number | null): void {
    this.node = node;
    this.genreArtists = null;
    this.render();
  }

  closeDock(): boolean {
    if (!this.dock.isOpen) return false;
    this.dock.close();
    return true;
  }

  private render(): void {
    const { slot, graph, names } = this.deps;
    const node = this.node;
    this.covers.clear();
    if (node === null) {
      slot.replaceChildren();
      return;
    }
    const isArtist = graph.nodes.kind[node] === KIND_ARTIST;
    // A genre shows its top albums; only a genre with no artists that have albums falls back to the start-here list.
    const top: TopAlbum[] = isArtist ? [] : topAlbumsOfGenre(graph, this.data, node);
    const ids = isArtist ? albumsOfArtist(this.data, node) : top.length > 0 ? top.map((t) => t.album) : albumsOfGenre(this.data, node);
    if (ids.length === 0) {
      const text = isArtist
        ? hasArtistSlot(this.data, node)
          ? 'No albums found for this artist.'
          : `Albums are listed for the ${artistSlots(this.data).toLocaleString('en-GB')} most notable artists only.`
        : 'No start-here albums: the data links no example artists to this genre.';
      slot.replaceChildren(h('p', { class: 'note', text }));
      return;
    }
    const rows = ids.map((id, i) => {
      const owner = isArtist ? node : top.length > 0 ? ((top[i] as TopAlbum).owner) : this.ownerFor(id, node);
      const sub = isArtist || owner === null ? null : names.name(owner);
      return this.row(id, owner, isArtist, sub);
    });
    const heading = isArtist ? 'Albums, oldest first' : top.length > 0 ? 'Top albums' : 'Start here';
    const note = isArtist ? null : top.length > 0 ? `The ${TOP_ALBUMS} most notable, one per artist, from this genre and its subgenres.` : 'Early to late, from artists linked to this genre.';
    const toggle = isArtist || top.length > 0 ? this.coversToggle() : null;
    slot.replaceChildren(
      h('h4', { text: heading }),
      ...(note === null ? [] : [h('p', { class: 'note', text: note })]),
      ...(toggle === null ? [] : [toggle]),
      h('ol', { class: 'albums', 'aria-label': isArtist ? 'Albums' : `${heading} albums` }, ...rows),
    );
    if (this.coversOn) {
      if (isArtist) this.covers.set(this.coverItems(ids.map((album) => ({ album, owner: node })), node, true));
      else if (top.length > 0) this.covers.set(this.coverItems(top, node));
    }
    this.markActive();
  }

  /** The covers for the map: spread over it for a genre's top albums, or floating round the artist in a ring for an artist's own. */
  private coverItems(top: readonly TopAlbum[], genre: number, ring = false): CoverItem[] {
    const { names, familyColour } = this.deps;
    return top.map((t, index) => {
      const rec = albumRecord(this.data, t.album);
      return {
        album: t.album,
        owner: t.owner,
        at: t.owner ?? genre,
        title: rec.title,
        mbid: rec.mbid,
        artistName: t.owner === null ? null : names.name(t.owner),
        colour: t.owner === null ? null : familyColour(t.owner),
        ...(ring ? { ring: { index, count: top.length } } : {}),
      };
    });
  }

  /** Turns the covers on the map on or off. Off, no cover is requested. */
  private coversToggle(): HTMLElement {
    const b = h('button', { type: 'button', class: 'link-button covers-toggle', 'aria-pressed': String(this.coversOn), text: 'Covers on the map' });
    b.addEventListener('click', () => {
      this.coversOn = !this.coversOn;
      this.render();
    });
    return b;
  }

  private ownerFor(album: number, genre: number): number | null {
    const owners = ownerNodes(this.data, album);
    if (owners.length === 0) return null;
    this.genreArtists ??= new Set(neighboursOf(this.deps.graph, genre));
    return owners.find((o) => this.genreArtists?.has(o)) ?? (owners[0] as number);
  }

  private row(id: number, owner: number | null, inArtistList: boolean, sub: string | null): HTMLElement {
    const rec = albumRecord(this.data, id);
    const year = rec.year === null ? '' : String(rec.year);
    const noLink = !hasAnyId(rec);
    const main = h('span', { class: 'album-main' }, h('span', { class: 'album-title', text: rec.title }), h('span', { class: 'album-year', text: year }));
    const lines: Node[] = [main];
    if (!inArtistList) lines.push(h('span', { class: 'album-sub', text: sub ?? '' }));
    if (noLink) lines.push(h('span', { class: 'mark', title: 'No streaming link is known for this album, so it can only be searched', text: 'no link' }));
    const button = h('button', { type: 'button', class: 'album', 'data-album': String(id) }, ...lines);
    button.addEventListener('click', () => this.openAlbum(id, owner));
    return h('li', {}, button);
  }

  private openAlbum(id: number, owner: number | null, select = true): void {
    const { names, familyColour, onPickArtist } = this.deps;
    this.dockOwner = owner;
    this.dock.open({ record: albumRecord(this.data, id), artistName: owner === null ? null : names.name(owner), colour: owner === null ? null : familyColour(owner) });
    if (select && owner !== null && owner !== this.node) onPickArtist(owner);
    else this.markActive();
  }

  private markActive(): void {
    const open = this.dock.current;
    for (const b of this.deps.slot.querySelectorAll<HTMLElement>('button.album')) {
      if (open !== null && b.dataset.album === String(open)) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    }
  }
}

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
