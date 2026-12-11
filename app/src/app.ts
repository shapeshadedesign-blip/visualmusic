import { loadBundle, loadManifest } from './data/load';
import { loadOrigins } from './data/origins';
import { buildGraph, neighboursOf, type Graph } from './data/graph';
import { canAdd, MAX_SELECTION, SELECTION_EDGE_CAP, toggleNode } from './data/selection';
import { fetchLabels, LabelStore } from './data/labels';
import { generateStress, syntheticLabels } from './data/stress';
import type { RawBundle } from './data/types';
import { KIND_ARTIST, KIND_GENRE, NODE_FLAG_ISLAND } from './data/types';
import { LensRegistry, familyLens } from './lenses/lens';
import { LIBRARY_LENS_ID, makeLibraryLens } from './lenses/library';
import { NO_CALLBACK, type BootCallback } from './library/auth/callback';
import { resolveSpotifyConfig } from './library/config';
import { browserSessionStorage, LibraryHost } from './library/host';
import type { LoadedLibrary } from './library/runtime';
import { ListenHost } from './listen/host';
import { PlatformPreference, browserLocalStorage } from './listen/preference';
import { familyPalette } from './lenses/palette';
import { LabelLayer, trackRects } from './scene/labelLayer';
import { installProfiler } from './debug/profile';
import type { Quality } from './scene/governor';
import { MapScene } from './scene/mapScene';
import type { Params } from './params';
import { createAbout } from './ui/about';
import { createAccount } from './ui/account';
import { createPlaylistBuilder } from './ui/playlistBuilder';
import { saveSelection, takeSelection } from './library/playlist/resume';
import { createControlsPanel, type ControlsState } from './ui/controlsPanel';
import { h, rgbCss } from './ui/dom';
import { createHud } from './ui/hud';
import { Readout } from './ui/readout';
import { Scrubber } from './ui/scrubber';
import { Search } from './ui/search';

const BASE = `${import.meta.env.BASE_URL}data/`;

function boot(root: HTMLElement): { set(msg: string): void; fail(msg: string, retry: () => void): void; done(): void } {
  const text = h('p', { class: 'boot-text', text: 'Loading' });
  const retry = h('button', { type: 'button', class: 'link-button', hidden: true, text: 'Try again' });
  const el = h('div', { class: 'boot', role: 'status' }, h('h1', { text: 'Visual Music' }), text, retry);
  root.appendChild(el);
  return {
    set(msg) {
      text.textContent = msg;
      el.classList.remove('failed');
      retry.hidden = true;
    },
    fail(msg, onRetry) {
      text.textContent = msg;
      el.classList.add('failed');
      retry.hidden = false;
      retry.onclick = onRetry;
    },
    done() {
      el.remove();
    },
  };
}

async function loadData(params: Params, progress: (m: string) => void): Promise<RawBundle> {
  if (params.stress === null) return loadBundle(BASE, progress);
  progress('Reading manifest');
  const manifest = await loadManifest(BASE);
  progress(`Generating ${params.stress.toLocaleString('en-GB')} synthetic nodes`);
  await new Promise((r) => setTimeout(r, 30));
  return generateStress(manifest, params.stress);
}

export async function startApp(root: HTMLElement, params: Params, callback: BootCallback = NO_CALLBACK): Promise<void> {
  const b = boot(root);
  let raw: RawBundle;
  try {
    raw = await loadData(params, b.set);
  } catch (err) {
    b.fail(`The data could not be loaded. ${err instanceof Error ? err.message : String(err)}`, () => window.location.reload());
    return;
  }
  b.set('Building the map');
  await new Promise((r) => requestAnimationFrame(() => r(null)));
  try {
    const graph = buildGraph(raw);
    mount(root, graph, params, callback);
    b.done();
  } catch (err) {
    console.error(err);
    b.fail(`The map could not start. ${err instanceof Error ? err.message : String(err)}`, () => window.location.reload());
  }
}

function mount(root: HTMLElement, graph: Graph, params: Params, callback: BootCallback): void {
  const synthetic = params.stress !== null;
  const stage = h('div', { class: 'stage' });
  root.appendChild(stage);

  const names = new LabelStore(() => (synthetic ? Promise.resolve(syntheticLabels(graph.nodes, graph.manifest)) : fetchLabels(BASE)));
  const palette = familyPalette(graph.manifest.families);
  const state: ControlsState = { lens: familyLens.id, quality: 'auto' as Quality, bloom: true, mono: false, showIsland: false, edgeOn: new Array<boolean>(8).fill(true), libraryOnly: false, view: 'flat' };
  const lenses = new LensRegistry();
  /** The selected nodes in the order chosen. One for a plain click; shift-click adds or removes. */
  let selection: number[] = [];
  /** The Add to selection button is pressed: a click or tap on the map adds a node instead of replacing the selection. */
  let adding = false;
  let hovered = -1;
  /** Things that follow the map view (the album covers), told whenever it moves. */
  const viewListeners: (() => void)[] = [];

  const hud = createHud();
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const scene = new MapScene(stage, graph, {
    onHover: (i) => {
      hovered = i;
      labelLayer.invalidate();
    },
    onClick: (i, additive) => {
      if (additive || adding) {
        if (i >= 0) toggle(i);
      } else select(i >= 0 ? i : null);
    },
    onStats: params.debug ? (s) => hud.debug(s, `${graph.count.toLocaleString('en-GB')} nodes, ${graph.edgeCount.toLocaleString('en-GB')} edges${synthetic ? ' (synthetic)' : ''}\ndistance ${scene.distance.toFixed(0)}  labels ${names.state.status}`) : undefined,
    onView: () => {
      labelLayer.invalidate();
      for (const fn of viewListeners) fn();
    },
  });
  const panelRects = trackRects(() => [...stage.querySelectorAll<HTMLElement>('.panel, .brand')]);
  const labelLayer = new LabelLayer(stage, scene, graph, names, {
    selected: () => selection,
    hovered: () => hovered,
    cutoffT: () => scrubber.cutoffT,
    hideIsland: () => !state.showIsland,
    neighbours: (i) => neighboursOf(graph, i),
    avoid: () => panelRects.get(),
  });

  const familyColour = (i: number): string => rgbCss(palette[graph.nodes.family[i] as number] ?? [0.5, 0.5, 0.5]);
  const pref = new PlatformPreference(browserLocalStorage());
  // The selection panel and the listen dock share this column, so the dock never overlaps the panel.
  const left = h('div', { class: 'left-column' });
  // Listening is for the real bundle only: the synthetic stress data has no album lists.
  const listen = new ListenHost(
    {
      base: BASE,
      graph,
      names,
      pref,
      dockParent: left,
      familyColour,
      onPickArtist: (i) => reveal(i),
      overlay: stage,
      avoid: () => panelRects.get(),
      project: (i, out) => scene.project(i, out),
      onView: (fn) => void viewListeners.push(fn),
      onLayout: () => {
        panelRects.refresh();
        labelLayer.invalidate();
      },
      // The platform choice lives in the dock now, so there is nothing else to hide when the album data does not fit.
      onUnavailable: () => undefined,
    },
    !synthetic,
  );
  // Holds the albums for a single node and, for the real bundle, the playlist builder.
  const readoutExtra = h('div', { class: 'readout-extra' }, listen.slot);
  const readout = new Readout(graph, (i) => names.name(i), familyColour, () => select(null), readoutExtra, () => {
    adding = !adding;
    refreshAdding();
  });
  left.append(readout.el);

  const FULL_NOTE = `Selection is full (${MAX_SELECTION}). Remove a node to add another.`;

  function refreshAdding(): void {
    readout.setAdding(adding, selection.length >= MAX_SELECTION);
  }

  /** The notes under the selection: edges left out, and (when `full`) why the last node was not added. */
  function refreshNotes(full = false): void {
    const notes: string[] = [];
    if (full) notes.push(FULL_NOTE);
    if (scene.edgesTruncated) notes.push(`Too many edges to draw, so only the first ${SELECTION_EDGE_CAP.toLocaleString('en-GB')} are shown.`);
    readout.setNotes(notes);
  }

  function setSelection(next: number[]): void {
    selection = next;
    if (next.length === 0) adding = false;
    scene.setSelectionSet(next);
    if (next.length > 1) readout.showSet(next, (node) => toggle(node));
    else readout.show(next[0] ?? null);
    // Albums and the listen dock belong to one node, so they follow a single selection only.
    listen.select(next.length === 1 ? (next[0] as number) : null);
    builder?.setSelection(next);
    refreshAdding();
    refreshNotes();
    labelLayer.invalidate();
  }

  function select(i: number | null): void {
    // A plain choice starts a new selection, so adding is switched off.
    adding = false;
    setSelection(i === null ? [] : [i]);
  }

  /** Adds the node to the selection, or takes it out if it is already in. A full selection takes no more and says so. */
  function toggle(i: number): void {
    if (!canAdd(selection, i)) {
      refreshNotes(true);
      return;
    }
    setSelection(toggleNode(selection, i));
  }

  /** Adds the node (nothing happens if it is already in), as Shift+Enter in search does. */
  function add(i: number): void {
    if (selection.includes(i)) return;
    toggle(i);
  }

  /** Selects a node the visitor chose by name or through an album: reveals it past the era cut-off and the unconnected-genre switch, then flies to it. */
  function reveal(i: number, additive = false): void {
    if (((graph.nodes.flags[i] as number) & NODE_FLAG_ISLAND) !== 0 && !state.showIsland) {
      state.showIsland = true;
      scene.setHideIsland(false);
      (document.getElementById('t-island') as HTMLInputElement).checked = true;
    }
    if ((graph.effT[i] as number) > scrubber.cutoffT) scrubber.setT(1);
    if (additive) add(i);
    else select(i);
    // A band: straight to its spot, tilted so its albums float round it. A genre: a closer look at where it sits.
    const genre = graph.nodes.kind[i] === KIND_GENRE;
    scene.flyToNode(i, genre ? undefined : scene.homeDistance * 0.12, genre ? undefined : 0.5);
  }

  const scrubber = new Scrubber(graph, {
    onChange: (t) => {
      scene.setCutoffT(t);
      labelLayer.invalidate();
    },
  });

  const about = createAbout(graph.manifest, synthetic);

  // The library (login or a pasted list) is for the real bundle only: the synthetic stress data has no artist names to match.
  const spotify = resolveSpotifyConfig(import.meta.env, window.location, import.meta.env.BASE_URL);
  const library = new LibraryHost({
    graph,
    names,
    spotify,
    fetch: (input, init) => window.fetch(input, init),
    crypto: window.crypto?.subtle ? window.crypto : null,
    store: browserSessionStorage(),
    now: () => Date.now(),
    navigate: (url) => window.location.assign(url),
    playlist: { graph, base: BASE, bundle: graph.manifest },
  });
  let libraryWeights: Float32Array | null = null;

  function applyLens(id: string): void {
    const lens = lenses.get(id);
    if (!lens) return;
    state.lens = id;
    scene.setLens(lens);
    controls.setLegend(lens, graph);
  }

  /** A library arrived, was replaced or was cleared: add, update or remove the library lens. */
  function onLibrary(lib: LoadedLibrary | null): void {
    // A library with nothing on the map would only dim everything, so it gets no lens.
    if (lib === null || lib.coverage.matched + lib.coverage.genres === 0) {
      libraryWeights = null;
      if (state.lens === LIBRARY_LENS_ID) applyLens(familyLens.id);
      lenses.remove(LIBRARY_LENS_ID);
      return;
    }
    libraryWeights = lib.weights;
    state.lens = LIBRARY_LENS_ID;
    lenses.add(makeLibraryLens(lib.weights, { libraryOnly: state.libraryOnly }));
    applyLens(LIBRARY_LENS_ID);
  }

  const account = synthetic ? null : createAccount({ host: library, spotify, onLibrary, onLoginSettled: () => builder?.setWaiting(false) });
  const builder = synthetic
    ? null
    : createPlaylistBuilder({
        host: library,
        spotify,
        nameOf: (i) => names.name(i),
        library: () => libraryWeights,
        beforeLogin: (nodes) => void saveSelection(browserSessionStorage(), nodes, Date.now()),
      });
  if (builder) {
    readoutExtra.append(builder.el);
    // The result of a create has a panel of its own, so it stays in view if the selection is changed or cleared meanwhile.
    left.append(builder.outcome);
    // Back from Spotify: until the login is finished the panel must not offer to log in again.
    if (callback.params.kind !== 'none') builder.setWaiting(true);
  }
  const ORIGINS_NOTE = 'Genres sit where they began; those with no known origin are in the south Pacific, and artists are round their genre.';
  const MAP_LAYOUT_NOTE = 'The place genres began could not be loaded, so the globe shows the map layout.';
  let originsLoaded: Promise<void> | null = null;
  /** Fetches origins.json once, on the first wish for the globe. A failure leaves the globe with the map layout. */
  function ensureOrigins(): Promise<void> {
    originsLoaded ??= synthetic
      ? Promise.resolve()
      : loadOrigins(BASE, graph.manifest).then((r) => {
          if (r.ok) scene.setOrigins(r.origins);
          else console.warn(`[visual-music] The globe shows the map layout: genre origins are not used (${r.reason}).`);
        });
    return originsLoaded;
  }
  const controls = createControlsPanel(graph, lenses, state, {
    onLens: applyLens,
    onLibraryOnly: (on) => {
      state.libraryOnly = on;
      if (libraryWeights === null) return;
      lenses.add(makeLibraryLens(libraryWeights, { libraryOnly: on }));
      if (state.lens === LIBRARY_LENS_ID) applyLens(LIBRARY_LENS_ID);
    },
    onView: (view) => {
      state.view = view;
      if (view === 'flat') {
        scene.setViewMode('flat');
        controls.setViewNote('');
        labelLayer.invalidate();
        return;
      }
      // The globe shows where genres began, which is in a file that is fetched the first time it is wanted.
      controls.setViewNote('Placing genres where they began');
      void ensureOrigins().then(() => {
        if (state.view !== 'globe') return;
        scene.setViewMode('globe');
        controls.setViewNote(scene.hasOrigins ? ORIGINS_NOTE : MAP_LAYOUT_NOTE);
        labelLayer.invalidate();
      });
    },
    onQuality: (q) => scene.setQuality((state.quality = q)),
    onBloom: (on) => scene.setBloom((state.bloom = on)),
    onMono: (on) => {
      state.mono = on;
      scene.setMono(on);
      document.body.classList.toggle('theme-mono', on);
      scrubber.redraw();
    },
    onIsland: (show) => {
      state.showIsland = show;
      scene.setHideIsland(!show);
      scene.flyHome(show);
      labelLayer.invalidate();
    },
    onEdgeType: (t, on) => {
      state.edgeOn[t] = on;
      scene.setEdgeTypeOn(t, on);
    },
    onAbout: () => about.open(),
  }, account?.el);

  const search = new Search(names, {
    describe: (i) => `${graph.nodes.kind[i] === KIND_ARTIST ? 'Artist' : 'Genre'}, ${graph.manifest.families[graph.nodes.family[i] as number]?.name ?? ''}`,
    onPick: (i, additive) => {
      reveal(i, additive);
    },
  });
  hud.brand.append(search.el);

  const ui = h('div', { class: 'ui' }, hud.brand, controls.el, left, scrubber.el);
  stage.append(hud.el, ui, about.el);
  panelRects.refresh();

  scene.setReducedMotion(motion.matches);
  motion.addEventListener('change', () => scene.setReducedMotion(motion.matches));
  scene.setLens(familyLens);
  scene.setHideIsland(true);
  controls.setLegend(familyLens, graph);
  if (account) void account.handleCallback(callback);
  // Back from giving playlist permission: the selection that was waiting comes back, so the visitor carries on where they were.
  const resumed = takeSelection(browserSessionStorage(), Date.now(), graph.count);
  if (resumed.length > 0 && callback.params.kind === 'code') setSelection(resumed);
  hud.status(`${graph.count.toLocaleString('en-GB')} nodes, ${graph.edgeCount.toLocaleString('en-GB')} edges${synthetic ? ', synthetic' : ''}`);
  if (params.debug) hud.enableDebug();

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      // The about dialog closes itself; Escape closes the listen dock before it clears the selection.
      if (document.querySelector('dialog[open]')) return;
      if (!listen.closeDock() && selection.length > 0) select(null);
    } else if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
      e.preventDefault();
      search.focus();
    }
  });

  // Names are only needed for labels and search; fetch them once the first frame is up.
  const idle = (window as unknown as { requestIdleCallback?: (fn: () => void) => void }).requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 400));
  idle(() => void names.load());
  if (params.debug) (window as unknown as { __mv: unknown }).__mv = { scene, graph, select, toggle, scrubber, names, labelLayer, library, profile: installProfiler(scene) };
}
