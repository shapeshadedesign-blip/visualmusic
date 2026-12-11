import type { Graph } from '../data/graph';
import type { LabelStore } from '../data/labels';
import type { Lens } from '../lenses/lens';
import type { YouControlView } from '../ui/controlsPanel';
import type { YouProvider } from '../ui/readout';
import { buildYouWeights, createMatcherData, ImportError, importFiles, importPastedText, applyAliases, loadAliases, youStorage, type ImportJob, type ImportProgress, type MatcherData, type YouAggregate } from '../you';
import { mapCoverageNote } from './copy';
import { YourMusicPanel, type PanelData } from './panel';
import { initialPanelState, reducePanel, FOLDER_DROPPED, type PanelEvent, type PanelState } from './panelState';
import { controlsLine, originNote, summaryView } from './summary';
import { youBlockFor } from './youBlock';
import { createYouIndex, type YouIndex } from './youIndex';
import { createYouLens } from './youLens';

/** What the lazily loaded part needs from the page. The main chunk implements these (see host.ts and app.ts). */
export interface YouDeps {
  graph: Graph;
  names: LabelStore;
  /** The panel is appended here. */
  stage: HTMLElement;
  controls: { setYou(view: YouControlView | null): void };
  readout: { setYou(provider: YouProvider | null): void };
  /** Gives the scene the lens built from the visitor's data, or null when the data is gone. Does not switch to it. */
  setYouLens(lens: Lens | null): void;
  layerOn(): boolean;
  /** Switches the colour lens to "Your listening" or back to the one used before. */
  setLayer(on: boolean): void;
  /** Selects a node on the map and flies to it. */
  reveal(node: number): void;
  onLayout(): void;
}

export interface YouController {
  open(opener: HTMLElement | null): void;
  /** True while data is loaded or an import is running: stored totals must not replace it. */
  busy(): boolean;
  restore(aggregate: YouAggregate, savedAt: number): Promise<void>;
  hideRemember(): void;
  /** The colour lens changed elsewhere: redraw the layer checkbox. */
  refresh(): void;
  deleteData(): Promise<void>;
}

const n = (v: number): string => v.toLocaleString('en-GB');

/** Same-site data directory, the one the map itself is loaded from. */
const BASE = `${import.meta.env.BASE_URL}data/`;
const ALIAS_SKIPPED = 'Alternative names could not be loaded, so only the names on the map were matched.';

export function createController(deps: YouDeps): YouController {
  return new Controller(deps);
}

class Controller implements YouController {
  private state: PanelState = initialPanelState;
  private aggregate: YouAggregate | null = null;
  private data: PanelData | null = null;
  private matcherData: MatcherData | null = null;
  /** Alternative names fetched for the first import that got them; null until then (a failed fetch is tried again at the next import). */
  private aliasData: MatcherData | null = null;
  /** Plain note that the last import used primary names only, or null. */
  private aliasNote: string | null = null;
  private job: ImportJob | null = null;
  /** Bumped when an import ends or its result must be ignored (delete). */
  private token = 0;
  private cancelRequested = false;
  private storageQueue: Promise<unknown> = Promise.resolve();
  private readonly panel: YourMusicPanel;

  constructor(private readonly deps: YouDeps) {
    this.panel = new YourMusicPanel({
      onLayout: () => deps.onLayout(),
      actions: {
        chooseFiles: (files) => void this.run((m, p) => importFiles(files, { matcher: m, onProgress: p })),
        pasteList: (text) => void this.run((m, p) => importPastedText(text, { matcher: m, onProgress: p })),
        folderDropped: () => this.dispatch({ type: 'notice', notice: FOLDER_DROPPED }),
        cancel: () => this.cancel(),
        reopenImport: () => this.dispatch({ type: 'import-form-opened' }),
        backToSummary: () => this.dispatch({ type: 'summary-opened' }),
        setLayer: (on) => deps.setLayer(on),
        setRemember: (on) => this.setRemember(on),
        deleteData: () => void this.deleteData(),
        // The panel sits over the middle of the map, so it gives way to the node the visitor picked.
        pick: (node) => {
          this.panel.close();
          deps.reveal(node);
        },
      },
    });
    deps.stage.append(this.panel.el);
  }

  open(opener: HTMLElement | null): void {
    this.panel.open(opener);
  }

  busy(): boolean {
    return this.state.hasData || this.state.phase === 'importing';
  }

  refresh(): void {
    this.render();
  }

  hideRemember(): void {
    this.dispatch({ type: 'storage-unavailable' });
  }

  async restore(aggregate: YouAggregate, savedAt: number): Promise<void> {
    if (this.busy()) return;
    await this.deps.names.load();
    if (this.busy()) return;
    if (!this.load(aggregate, savedAt)) return;
    this.dispatch({ type: 'restored' });
  }

  async deleteData(): Promise<void> {
    const remembered = this.state.remember === 'on' || this.state.remember === 'saving';
    this.token++;
    this.cancelRequested = false;
    this.job?.cancel();
    this.job = null;
    this.drop();
    this.dispatch({ type: 'deleted' });
    // Always cleared, even when this visit never saved anything: it also removes totals saved on an earlier visit.
    const ok = await this.enqueue(() => youStorage.clear());
    if (!ok && remembered) {
      this.dispatch({ type: 'notice', notice: { tone: 'problem', text: 'Your data was removed from memory, but this browser did not confirm that it was removed from storage. Clear this site’s data in the browser settings to be sure.' } });
    }
  }

  // Import

  private async matcher(): Promise<MatcherData> {
    if (this.matcherData) return this.matcherData;
    await this.deps.names.load();
    const { names, graph } = this.deps;
    if (names.state.status !== 'ready') throw new Error('names');
    this.matcherData = createMatcherData(graph, names.state.labels.labels);
    return this.matcherData;
  }

  /**
   * The matcher with alternative names added. aliases.json is fetched here, when an import starts, and never at page load.
   * Any failure is a plain warning in the console and a line in the summary; the import goes on with the names on the map.
   */
  private async matcherWithAliases(): Promise<MatcherData> {
    const primary = await this.matcher();
    if (this.aliasData) return this.aliasData;
    const { matcher, skipped } = applyAliases(primary, await loadAliases(BASE, this.deps.graph.manifest));
    if (skipped === null) {
      this.aliasNote = null;
      return (this.aliasData = matcher);
    }
    console.warn(`[music-visual] Alternative artist names were not used: ${skipped}. Only the names on the map were matched.`);
    this.aliasNote = ALIAS_SKIPPED;
    return matcher;
  }

  private async run(start: (matcher: MatcherData, onProgress: (p: ImportProgress) => void) => ImportJob): Promise<void> {
    if (this.state.phase === 'importing') return;
    const token = ++this.token;
    this.cancelRequested = false;
    this.dispatch({ type: 'import-started' });
    let matcher: MatcherData;
    try {
      matcher = await this.matcherWithAliases();
    } catch {
      if (token === this.token) this.dispatch({ type: 'names-failed' });
      return;
    }
    if (token !== this.token) return;
    if (this.cancelRequested) {
      this.dispatch({ type: 'import-failed', code: 'cancelled', message: '' });
      return;
    }
    const job = start(matcher, (progress) => {
      if (token === this.token) this.dispatch({ type: 'progress', progress });
    });
    this.job = job;
    try {
      const aggregate = await job.done;
      if (token !== this.token) return;
      this.job = null;
      if (this.aliasNote) aggregate.summary.warnings.push(this.aliasNote);
      if (!this.load(aggregate, null)) {
        this.dispatch({ type: 'import-failed', code: 'failed', message: '' });
        return;
      }
      this.dispatch({ type: 'import-finished' });
      this.deps.setLayer(true);
      // A visitor who ticked "Remember" keeps that choice: the new totals replace the stored ones.
      if (this.state.remember === 'saving') void this.save();
    } catch (err) {
      if (token !== this.token) return;
      this.job = null;
      this.dispatch(err instanceof ImportError ? { type: 'import-failed', code: err.code, message: err.message } : { type: 'import-failed', code: 'failed', message: '' });
    }
  }

  private cancel(): void {
    this.cancelRequested = true;
    this.job?.cancel();
  }

  // Data

  /** Makes the aggregate the loaded data: weights, lens, index, selection block, panel content. False if it does not fit this map. */
  private load(aggregate: YouAggregate, savedAt: number | null): boolean {
    const { graph, names } = this.deps;
    let index: YouIndex;
    let lens: Lens;
    try {
      const weights = buildYouWeights(aggregate, graph);
      index = createYouIndex(aggregate, weights, graph);
      lens = createYouLens(weights);
    } catch {
      return false;
    }
    this.aggregate = aggregate;
    const nameOf = (i: number): string => names.name(i) ?? `Node ${i}`;
    const named = (list: { node: number; plays: number }[]) => list.map((t) => ({ node: t.node, name: nameOf(t.node), value: `${n(t.plays)} plays` }));
    const s = aggregate.summary;
    this.data = {
      summary: summaryView(s),
      originNote: savedAt === null ? originNote('import', null) : originNote('device', savedAt),
      coverage: mapCoverageNote(graph.manifest.counts.artists),
      topGenres: named(index.topGenres),
      topArtists: named(index.topArtists),
      unmatched: s.topUnmatched.map((u) => ({ name: u.name, plays: `${n(u.plays)} ${u.plays === 1 ? 'play' : 'plays'}` })),
    };
    this.deps.setYouLens(lens);
    this.deps.readout.setYou({ block: (i) => youBlockFor(i, graph.nodes.kind[i] as number, index, (k) => names.name(k)), pick: (i) => this.deps.reveal(i) });
    return true;
  }

  /** Forgets the loaded data. */
  private drop(): void {
    this.aggregate = null;
    this.data = null;
    this.deps.setYouLens(null);
    this.deps.readout.setYou(null);
    this.deps.controls.setYou(null);
  }

  // Storage

  private enqueue<T>(op: () => Promise<T>): Promise<T> {
    const next = this.storageQueue.then(op, op);
    this.storageQueue = next.catch(() => undefined);
    return next;
  }

  private setRemember(on: boolean): void {
    const before = this.state.remember;
    this.dispatch({ type: 'remember-requested', on });
    if (this.state.remember === before) return;
    if (on) void this.save();
    else void this.enqueue(() => youStorage.clear());
  }

  private async save(): Promise<void> {
    const aggregate = this.aggregate;
    if (!aggregate) return;
    const ok = await this.enqueue(() => youStorage.save(aggregate));
    this.dispatch({ type: 'remember-result', ok });
  }

  // State and drawing

  private dispatch(e: PanelEvent): void {
    this.state = reducePanel(this.state, e);
    this.render(e.type !== 'progress');
  }

  private render(controlsToo = true): void {
    const s = this.state;
    this.panel.update(s, this.data, this.deps.layerOn());
    if (controlsToo && this.aggregate) {
      const note = s.origin === 'device' ? 'Loaded from this device.' : s.remember === 'on' ? 'Saved on this device.' : 'This visit only. Not saved.';
      this.deps.controls.setYou({ line: controlsLine(this.aggregate.summary), note });
    }
  }
}
