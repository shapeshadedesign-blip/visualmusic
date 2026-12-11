import type { Graph } from '../data/graph';
import type { LabelStore } from '../data/labels';
import { h } from '../ui/dom';
import type { ListenController } from './controller';
import type { PlatformPreference } from './preference';

export interface HostDeps {
  base: string;
  graph: Graph;
  names: LabelStore;
  pref: PlatformPreference;
  dockParent: HTMLElement;
  familyColour(node: number): string;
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
  /** The album data does not fit this bundle (or is unusable): listening is switched off for the session. */
  onUnavailable(): void;
}

type State =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; controller: ListenController }
  | { status: 'failed'; message: string }
  | { status: 'off' };

export type SelectionEffect = 'ignore' | 'clear' | 'hide' | 'show' | 'load';

/**
 * What selecting a node (or nothing) does in each state. While failed it does nothing, so the "Try again" button
 * stays and is the only way to retry: otherwise a persistent 404 would refetch the manifest on every click.
 */
export function selectionEffect(status: State['status'], node: number | null): SelectionEffect {
  if (status === 'off' || status === 'failed') return 'ignore';
  if (node === null) return status === 'ready' ? 'hide' : 'clear';
  return status === 'ready' ? 'show' : 'load';
}

/**
 * Stays in the main chunk and is tiny. The albums code (decoding, album lists, the dock) and the albums
 * file are fetched the first time a node is selected, not at page load.
 */
export class ListenHost {
  /** Goes inside the selection panel. */
  readonly slot = h('div', { class: 'albums-slot' });
  private state: State = { status: 'idle' };
  private node: number | null = null;
  private pending: Promise<void> | null = null;

  constructor(private readonly deps: HostDeps, enabled: boolean) {
    if (!enabled) this.state = { status: 'off' };
  }

  select(node: number | null): void {
    this.node = node;
    switch (selectionEffect(this.state.status, node)) {
      case 'ignore':
        return;
      case 'clear':
        this.slot.replaceChildren();
        return;
      case 'hide':
        if (this.state.status === 'ready') this.state.controller.show(null);
        return;
      case 'show':
        if (this.state.status === 'ready') this.state.controller.show(node);
        return;
      case 'load':
        void this.load();
    }
  }

  closeDock(): boolean {
    return this.state.status === 'ready' ? this.state.controller.closeDock() : false;
  }

  private load(): Promise<void> {
    if (this.pending) return this.pending;
    this.state = { status: 'loading' };
    this.slot.replaceChildren(h('p', { class: 'note', role: 'status', text: 'Loading albums' }));
    const slot = this.slot;
    this.pending = import('./controller')
      .then(({ startListening }) => startListening(this.deps.base, { ...this.deps, slot }))
      .then((res) => {
        if (res.status === 'ready') {
          this.state = { status: 'ready', controller: res.controller };
          res.controller.show(this.node);
        } else if (res.status === 'mismatch') {
          console.warn(`[visual-music] Listening is hidden: the album data does not match this data bundle (${res.reason}). Rebuild it with "cd spike && uv run python -m pipeline.albums".`);
          this.state = { status: 'off' };
          this.slot.replaceChildren();
          this.deps.onUnavailable();
        } else {
          this.fail(res.message);
        }
      })
      .catch((err: unknown) => this.fail(err instanceof Error ? err.message : String(err)))
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }

  private fail(message: string): void {
    console.warn(`[visual-music] Albums could not be loaded: ${message}`);
    this.state = { status: 'failed', message };
    const retry = h('button', { type: 'button', class: 'link-button', text: 'Try again' });
    retry.addEventListener('click', () => {
      this.state = { status: 'idle' };
      void this.load();
    });
    this.slot.replaceChildren(h('p', { class: 'note', role: 'status', text: 'Albums could not be loaded.' }), retry);
  }
}
