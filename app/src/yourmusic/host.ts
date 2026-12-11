import type { Graph } from '../data/graph';
import type { LabelStore } from '../data/labels';
import type { Lens } from '../lenses/lens';
import type { YouControlView } from '../ui/controlsPanel';
import type { YouProvider } from '../ui/readout';
import type { YouController } from './controller';

export interface YouHostDeps {
  graph: Graph;
  names: LabelStore;
  stage: HTMLElement;
  controls: { setYou(view: YouControlView | null): void };
  readout: { setYou(provider: YouProvider | null): void };
  setYouLens(lens: Lens | null): void;
  layerOn(): boolean;
  setLayer(on: boolean): void;
  reveal(node: number): void;
  onLayout(): void;
}

/**
 * Stays in the main chunk and is small. The panel, the importer glue and the "You" block are fetched when the visitor opens
 * the panel or when stored totals are found; the stored-data check itself loads only the importer's storage and matcher code.
 */
export class YouHost {
  private controller: YouController | null = null;
  private loading: Promise<YouController> | null = null;
  private storageUnavailable = false;

  constructor(private readonly deps: YouHostDeps) {}

  open(opener: HTMLElement | null): void {
    this.ensure().then(
      (c) => c.open(opener),
      (err: unknown) => console.warn('[music-visual] The Your music panel could not be loaded.', err),
    );
  }

  /** Only a loaded controller can hold data, so with none there is nothing to delete. */
  deleteData(): void {
    void this.controller?.deleteData();
  }

  /** The colour lens changed in the Controls panel. */
  layerChanged(): void {
    this.controller?.refresh();
  }

  /**
   * Looks for totals the visitor chose to keep on this device. Call it once the map has drawn: it never delays the first frame.
   * Totals for another version of the data are dropped by the storage without a word.
   */
  async checkStored(): Promise<void> {
    const [you, { decideRestore }] = await Promise.all([import('../you'), import('./restore')]);
    const bundleKey = you.bundleKeyOf(this.deps.graph.manifest);
    const decision = decideRestore(await you.youStorage.load(bundleKey), { bundleKey, busy: this.controller?.busy() ?? false });
    if (decision.action === 'hide-remember') {
      this.storageUnavailable = true;
      this.controller?.hideRemember();
    } else if (decision.action === 'restore') {
      await (await this.ensure()).restore(decision.aggregate, decision.savedAt);
    }
  }

  private ensure(): Promise<YouController> {
    if (this.controller) return Promise.resolve(this.controller);
    this.loading ??= import('./controller').then(({ createController }) => {
      const c = createController(this.deps);
      if (this.storageUnavailable) c.hideRemember();
      this.controller = c;
      return c;
    });
    // A failed download is retried on the next call.
    this.loading.catch(() => (this.loading = null));
    return this.loading;
  }
}
