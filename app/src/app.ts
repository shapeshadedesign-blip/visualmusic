import { loadBundle, loadManifest } from './data/load';
import { buildGraph, neighboursOf, type Graph } from './data/graph';
import { fetchLabels, LabelStore } from './data/labels';
import { generateStress, syntheticLabels } from './data/stress';
import type { RawBundle } from './data/types';
import { KIND_ARTIST, KIND_GENRE, NODE_FLAG_ISLAND } from './data/types';
import { LENSES, familyLens, type Lens } from './lenses/lens';
import { YOU_LENS_ID } from './lenses/youIds';
import { ListenHost } from './listen/host';
import { PlatformPreference, browserLocalStorage } from './listen/preference';
import { familyPalette } from './lenses/palette';
import { LabelLayer, trackRects } from './scene/labelLayer';
import { installProfiler } from './debug/profile';
import type { Quality } from './scene/governor';
import { MapScene } from './scene/mapScene';
import type { Params } from './params';
import { createAbout } from './ui/about';
import { createControlsPanel, type ControlsState } from './ui/controlsPanel';
import { h, rgbCss } from './ui/dom';
import { createHud } from './ui/hud';
import { Readout } from './ui/readout';
import { Scrubber } from './ui/scrubber';
import { YouHost } from './yourmusic/host';
import { Search } from './ui/search';

const BASE = `${import.meta.env.BASE_URL}data/`;

function boot(root: HTMLElement): { set(msg: string): void; fail(msg: string, retry: () => void): void; done(): void } {
  const text = h('p', { class: 'boot-text', text: 'Loading' });
  const retry = h('button', { type: 'button', class: 'link-button', hidden: true, text: 'Try again' });
  const el = h('div', { class: 'boot', role: 'status' }, h('h1', { text: 'Music Visual' }), text, retry);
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

export async function startApp(root: HTMLElement, params: Params): Promise<void> {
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
    mount(root, graph, params);
    b.done();
  } catch (err) {
    console.error(err);
    b.fail(`The map could not start. ${err instanceof Error ? err.message : String(err)}`, () => window.location.reload());
  }
}

function mount(root: HTMLElement, graph: Graph, params: Params): void {
  const synthetic = params.stress !== null;
  const stage = h('div', { class: 'stage' });
  root.appendChild(stage);

  const names = new LabelStore(() => (synthetic ? Promise.resolve(syntheticLabels(graph.nodes, graph.manifest)) : fetchLabels(BASE)));
  const palette = familyPalette(graph.manifest.families);
  const state: ControlsState = { lens: familyLens.id, quality: 'auto' as Quality, bloom: true, mono: false, showIsland: false, edgeOn: new Array<boolean>(8).fill(true) };
  let selected: number | null = null;
  let hovered = -1;

  const hud = createHud();
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const scene = new MapScene(stage, graph, {
    onHover: (i) => {
      hovered = i;
      labelLayer.invalidate();
    },
    onClick: (i) => select(i >= 0 ? i : null),
    onStats: params.debug ? (s) => hud.debug(s, `${graph.count.toLocaleString('en-GB')} nodes, ${graph.edgeCount.toLocaleString('en-GB')} edges${synthetic ? ' (synthetic)' : ''}\ndistance ${scene.distance.toFixed(0)}  labels ${names.state.status}`) : undefined,
    onView: () => labelLayer.invalidate(),
  });
  const panelRects = trackRects(() => [...stage.querySelectorAll<HTMLElement>('.panel, .brand')]);
  const labelLayer = new LabelLayer(stage, scene, graph, names, {
    selected: () => selected,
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
      onLayout: () => {
        panelRects.refresh();
        labelLayer.invalidate();
      },
      onUnavailable: () => controls.setListening(false),
    },
    !synthetic,
  );
  const readout = new Readout(graph, (i) => names.name(i), familyColour, () => select(null), listen.slot);
  left.append(readout.el);

  function select(i: number | null): void {
    selected = i;
    scene.setSelection(i);
    readout.show(i);
    listen.select(i);
    labelLayer.invalidate();
  }

  /** Selects a node the visitor chose by name or through an album: reveals it past the era cut-off and the unconnected-genre switch, then flies to it. */
  function reveal(i: number): void {
    if (((graph.nodes.flags[i] as number) & NODE_FLAG_ISLAND) !== 0 && !state.showIsland) {
      state.showIsland = true;
      scene.setHideIsland(false);
      (document.getElementById('t-island') as HTMLInputElement).checked = true;
    }
    if ((graph.effT[i] as number) > scrubber.cutoffT) scrubber.setT(1);
    select(i);
    scene.flyToNode(i, graph.nodes.kind[i] === KIND_GENRE ? undefined : scene.homeDistance * 0.12);
  }

  const scrubber = new Scrubber(graph, {
    onChange: (t) => {
      scene.setCutoffT(t);
      labelLayer.invalidate();
    },
  });

  // The "Your listening" lens exists only while data is loaded; the colour lens used before it is what the layer toggle returns to.
  let youLens: Lens | null = null;
  let lensBeforeYou = familyLens.id;
  function applyLens(id: string): void {
    const lens = id === YOU_LENS_ID ? youLens : LENSES.find((l) => l.id === id);
    if (!lens) return;
    if (id !== YOU_LENS_ID) lensBeforeYou = id;
    state.lens = id;
    scene.setLens(lens);
    controls.setLegend(lens, graph);
    controls.setLens(id);
    you.layerChanged();
  }

  const about = createAbout(graph.manifest, synthetic);
  const controls = createControlsPanel(graph, LENSES, state, {
    onLens: (id) => applyLens(id),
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
    onYouOpen: (opener) => you.open(opener),
    onYouLayer: (on) => applyLens(on ? YOU_LENS_ID : lensBeforeYou),
    onYouDelete: () => you.deleteData(),
  }, pref);

  const you = new YouHost({
    graph,
    names,
    stage,
    controls,
    readout,
    setYouLens: (lens) => {
      const showing = state.lens === YOU_LENS_ID;
      youLens = lens;
      // New data while the layer is showing rebuilds it once; no data takes the layer off.
      if (showing) applyLens(lens ? YOU_LENS_ID : lensBeforeYou);
    },
    layerOn: () => state.lens === YOU_LENS_ID,
    setLayer: (on) => applyLens(on ? YOU_LENS_ID : lensBeforeYou),
    reveal: (i) => reveal(i),
    onLayout: () => {
      panelRects.refresh();
      labelLayer.invalidate();
    },
  });
  controls.setYouAvailable(!synthetic);

  const search = new Search(names, {
    describe: (i) => `${graph.nodes.kind[i] === KIND_ARTIST ? 'Artist' : 'Genre'}, ${graph.manifest.families[graph.nodes.family[i] as number]?.name ?? ''}`,
    onPick: (i) => {
      reveal(i);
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
  hud.status(`${graph.count.toLocaleString('en-GB')} nodes, ${graph.edgeCount.toLocaleString('en-GB')} edges${synthetic ? ', synthetic' : ''}`);
  if (params.debug) hud.enableDebug();

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      // A modal dialog (About) closes itself. The non-modal Your music panel handles Escape when focus is inside it and stops it there.
      // Escape closes the listen dock before it clears the selection.
      if (document.querySelector('dialog[open]:modal')) return;
      if (!listen.closeDock() && selected !== null) select(null);
    } else if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
      e.preventDefault();
      search.focus();
    }
  });

  // Names are only needed for labels and search; fetch them once the first frame is up.
  const idle = (window as unknown as { requestIdleCallback?: (fn: () => void) => void }).requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 400));
  idle(() => void names.load());
  // Totals the visitor chose to keep on this device are looked for only after the map has drawn.
  if (!synthetic) requestAnimationFrame(() => requestAnimationFrame(() => idle(() => void you.checkStored().catch((err: unknown) => console.warn('[music-visual] Stored listening could not be checked.', err)))));
  if (params.debug) {
    const mv = { scene, graph, select, scrubber, names, labelLayer, profile: installProfiler(scene), you: undefined as unknown };
    (window as unknown as { __mv: unknown }).__mv = mv;
    // The importer matches against real artist names, so it is not offered on the synthetic stress map; its code loads separately.
    if (!synthetic) void import('./you/debug').then((m) => (mv.you = m.createYouDebug(graph, names)));
  }
}
