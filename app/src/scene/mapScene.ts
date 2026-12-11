import { PerspectiveCamera, Scene, Vector3, WebGLRenderer, type Mesh } from 'three';
import { CameraRig } from '../controls/cameraRig';
import { GlobeRig } from '../controls/globeRig';
import type { ViewRig } from '../controls/viewRig';
import { attachPointerControls } from '../controls/pointer';
import type { Graph } from '../data/graph';
import { Probe } from '../debug/probe';
import { fillColours, type Lens } from '../lenses/lens';
import { Bloom } from './bloom';
import { NodeTextures } from './dataTextures';
import { createGlobeBody } from './globeBody';
import { fromLatLon, layoutEarth } from './earth';
import { facing, flatPositions, layoutGlobe, type GlobeLayout } from './globe';
import type { Origins } from '../data/origins';
import { markSelection, selectionEdges } from '../data/selection';
import { createBaseEdges, SelectionEdges } from './edges';
import { initialGovernor, pixelRatioFor, postSettings, renderScale, stepGovernor, type GovernorState, type Quality } from './governor';
import { lodFor } from './lod';
import { createNodeMesh, createPickMesh } from './nodes';
import { createPickUniforms, Picker } from './picking';
import { isActive, MAX_FPS, nextDelay, shouldDraw, type FrameDemand } from './scheduler';
import { createShared, Z_SCALE, type Shared } from './uniforms';

const GROUND = 0x05060a;
const FOV = 32;
/** Leaves room around the framed cloud for the side panels. */
const FIT_MARGIN = 1.5;
/** The globe fills about this share of the view's height less than the full height. */
const GLOBE_FIT_MARGIN = 1.6;
const FRONT = new Vector3(0, 0, 1);
const NORTH = new Vector3(0, 1, 0);
/** Where the Earth globe first looks: the Atlantic, with the Americas and Europe both in view. */
const EARTH_HOME = new Vector3(...fromLatLon(28, -35));
/** Node count of the real bundle; larger graphs get proportionally dimmer nodes. */
const REFERENCE_NODES = 35000;
const COLOUR_FADE_SECONDS = 0.7;
const SELECT_FADE_SECONDS = 0.35;
const DIM_NODES = 0.1;
const DIM_EDGES = 0.18;
/** Hover picks are spaced at least this far apart, and wait for the camera to be still. */
const PICK_GAP_MS = 40;
const PICK_RETRY_MS = 60;

/** How the map is laid out: wrapped round a globe, or flat. */
export type ViewMode = 'globe' | 'flat';

export interface FrameStats {
  /** Frames drawn per second over the last interval; 0 when the scene was idle. */
  fps: number;
  frameMs: number;
  calls: number;
  /** True when the page reports itself hidden. */
  hidden: boolean;
  idle: boolean;
  /** Share of the allocated resolution drawn on the last frame, and the pixel ratio it was allocated at. */
  scale: number;
  ratio: number;
}

export interface SceneEvents {
  onHover(node: number): void;
  /** A click on a node (-1 for empty space). `additive` is true for a shift-click, which adds to or removes from the selection. */
  onClick(node: number, additive: boolean): void;
  onStats?(s: FrameStats): void;
  /** The camera moved or is moving: labels follow it. */
  onView?(): void;
}

/**
 * Owns the renderer, camera, layers and the frame scheduler. All filtering, fading and colouring happens in
 * shaders. Frames are drawn on demand (see scheduler.ts): nothing while the view is still, at most 60 per
 * second while it moves, 30 for the pulses of a selection, none while the page is hidden.
 */
export class MapScene {
  readonly shared: Shared = createShared();
  readonly camera = new PerspectiveCamera(FOV, 1, 10, 30000);
  readonly textures: NodeTextures;
  readonly probe: Probe;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly picker: Picker;
  private readonly selEdges: SelectionEdges;
  private readonly flatRig: CameraRig;
  private readonly globeRig: GlobeRig;
  private current: ViewRig;
  private mode: ViewMode = 'flat';
  /** The globe's layout: where genres began once the origins are known, else the flat layout wrapped round the sphere. */
  private layout: GlobeLayout;
  /** The direction the globe returns to: the front of the wrapped layout, or the Atlantic once genres are on Earth. */
  private home = FRONT;
  private readonly wrapped: GlobeLayout;
  private readonly flatPos: Float32Array;
  private readonly body: Mesh;
  private bloom: Bloom | null = null;
  private bloomOn = true;
  private bloomStrength = 1;
  private lens: Lens | null = null;
  private colourMix = 1;
  private selection: readonly number[] = [];
  private truncated = false;
  private tagged: number[] = [];
  private dimT = 0;
  private hoverX = 0;
  private hoverY = 0;
  private hoverWanted = false;
  private clickPending: { x: number; y: number; additive: boolean } | null = null;
  private lastHover = -1;
  private dragging = false;
  private pickTimer = 0;
  private lastPick = -1e9;
  private raf = 0;
  private timer = 0;
  private lastDraw = -1e9;
  private lastMove = -1e9;
  private dirty = true;
  private needsSettle = false;
  private drawn = 0;
  private lastSince = 0;
  private statTimer = 0;
  private time = 0;
  private quality: Quality = 'auto';
  private gov: GovernorState = initialGovernor();
  private baseRatio = 1;
  private scale = 1;
  private cssW = 1;
  private cssH = 1;
  private fitDistance = 3000;
  private reduced = false;
  /** True until the visitor first moves the view: a change of window size (or turning a phone) then re-frames the map. */
  private fitPending = true;
  /** False while the constructor runs: the first framing must not reach the labels, which do not exist yet. */
  private constructed = false;
  private readonly tmpV = new Vector3();
  private readonly tmpDir = new Vector3();
  private readonly stopPointer: () => void;
  private readonly onVisibility = (): void => {
    if (document.hidden) {
      this.cancelFrame();
    } else {
      this.lastDraw = -1e9;
      this.invalidate();
    }
  };
  private readonly onPointerUp = (): void => {
    if (!this.dragging) return;
    this.dragging = false;
    this.invalidate(true);
  };

  constructor(private readonly host: HTMLElement, private readonly graph: Graph, private readonly events: SceneEvents) {
    // The scene target is multisampled itself; the canvas only receives the final composite, so it needs no antialiasing.
    this.renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance', alpha: false });
    this.renderer.setClearColor(GROUND, 1);
    this.renderer.info.autoReset = false;
    this.renderer.domElement.className = 'map-canvas';
    host.appendChild(this.renderer.domElement);
    this.probe = new Probe(this.renderer.getContext() as WebGL2RenderingContext);

    this.textures = new NodeTextures(graph);
    const s = this.shared;
    s.uPos.value = this.textures.pos;
    s.uMeta.value = this.textures.meta;
    s.uColA.value = this.textures.colA;
    s.uColB.value = this.textures.colB;
    s.uState.value = this.textures.state;
    s.uTexW.value = this.textures.width;
    s.uNodeCount.value = graph.count;
    s.uGenreCount.value = Math.max(graph.genreCount, 1);

    s.uNodeGain.value = Math.min(1, Math.pow(REFERENCE_NODES / graph.count, 0.7));
    const nodes = createNodeMesh(s, graph.count);
    const pickUniforms = createPickUniforms();
    const pickMesh = createPickMesh(s, pickUniforms, graph.count);
    this.picker = new Picker(pickMesh, pickUniforms);
    this.selEdges = new SelectionEdges(s, graph);
    this.wrapped = this.layout = layoutGlobe(graph);
    this.flatPos = flatPositions(graph, Z_SCALE);
    this.body = createGlobeBody(this.layout.bodyRadius, s.uMono);
    s.uBodyR.value = this.layout.bodyRadius;
    this.scene.add(this.body, ...createBaseEdges(s, graph), nodes, this.selEdges.mesh);

    this.flatRig = new CameraRig(this.camera, { minDistance: 90, maxDistance: 9000, maxTilt: Math.PI, maxYaw: Infinity });
    this.globeRig = new GlobeRig(this.camera, this.layout.radius, { minDistance: 90, maxDistance: 4000, maxTilt: Math.PI }, 2000);
    this.current = this.flatRig;
    const changed = (): void => {
      if (!this.constructed) return;
      this.invalidate(true);
      this.events.onView?.();
    };
    this.applyMode('flat');
    // Set after the first framing, which must not reach the labels before they exist.
    this.flatRig.onChange = changed;
    this.globeRig.onChange = changed;
    // The pointer drives whichever rig is current, so switching the view needs no new listeners.
    const self = this;
    const drive = {
      pan: (a: { x: number; y: number }, b: { x: number; y: number }): void => this.current.pan(a, b),
      zoomAt: (f: number, x: number, y: number): void => this.current.zoomAt(f, x, y),
      rotate: (t: number, y: number): void => this.current.rotate(t, y),
      fling: (kind: 'pan' | 'rotate', a: number, b: number, at?: { x: number; y: number }): void => this.current.fling(kind, a, b, at),
      stopFling: (): void => this.current.stopFling(),
      get dragMode(): 'pan' | 'orbit' {
        return self.current.dragMode;
      },
    };
    this.stopPointer = attachPointerControls(this.renderer.domElement, drive, {
      onHover: (x, y) => {
        this.hoverX = x;
        this.hoverY = y;
        this.hoverWanted = true;
        this.queuePick(PICK_GAP_MS);
      },
      onLeave: () => {
        this.hoverWanted = false;
        this.setHover(-1);
      },
      onClick: (x, y, additive) => {
        this.clickPending = { x, y, additive };
        this.queuePick(0);
      },
    });
    this.renderer.domElement.addEventListener('pointerdown', () => {
      this.dragging = true;
      this.fitPending = false;
    });
    this.renderer.domElement.addEventListener('wheel', () => (this.fitPending = false), { passive: true });
    window.addEventListener('pointerup', this.onPointerUp);
    document.addEventListener('visibilitychange', this.onVisibility);
    new ResizeObserver(() => this.resize()).observe(host);
    this.watchPixelRatio();
    this.resize();
    if (events.onStats) this.statTimer = window.setInterval(() => this.reportStats(), 500);
    this.constructed = true;
  }

  /** Moving the window to a screen with another pixel density changes devicePixelRatio without a resize event. */
  private watchPixelRatio(): void {
    const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    mq.addEventListener(
      'change',
      () => {
        this.resize();
        this.watchPixelRatio();
      },
      { once: true },
    );
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  get size(): { w: number; h: number } {
    return { w: this.cssW, h: this.cssH };
  }

  get distance(): number {
    return this.rig.distance;
  }

  get homeDistance(): number {
    return this.fitDistance;
  }

  get currentQuality(): Quality {
    return this.quality;
  }

  get rig(): ViewRig {
    return this.current;
  }

  get viewMode(): ViewMode {
    return this.mode;
  }

  /** Switches between the globe and the flat map: the node positions, the edge curves and the camera all follow. */
  setViewMode(mode: ViewMode): void {
    if (mode === this.mode) return;
    this.applyMode(mode);
  }

  /**
   * Puts genres on the globe where they began (null goes back to the flat layout wrapped round it). The change shows
   * at once if the globe is up, and the camera stays where it is.
   */
  setOrigins(origins: Origins | null): void {
    this.layout = origins ? layoutEarth(this.graph, origins, this.wrapped) : this.wrapped;
    this.home = origins ? EARTH_HOME : FRONT;
    if (this.mode === 'globe') {
      this.writePositions();
      this.invalidate(true);
    }
  }

  /** True when the globe shows where genres began. */
  get hasOrigins(): boolean {
    return this.layout !== this.wrapped;
  }

  private writePositions(): void {
    const src = this.mode === 'globe' ? this.layout.positions : this.flatPos;
    const data = this.textures.pos.image.data as Float32Array;
    for (let i = 0; i < this.graph.count; i++) {
      data[4 * i] = src[3 * i] as number;
      data[4 * i + 1] = src[3 * i + 1] as number;
      data[4 * i + 2] = src[3 * i + 2] as number;
    }
    this.textures.pos.needsUpdate = true;
  }

  private applyMode(mode: ViewMode): void {
    this.mode = mode;
    this.writePositions();
    this.shared.uGlobe.value = mode === 'globe' ? 1 : 0;
    this.body.visible = mode === 'globe';
    this.current = mode === 'globe' ? this.globeRig : this.flatRig;
    this.fitHome(this.shared.uHideIsland.value < 0.5);
    this.invalidate(true);
  }

  /** The unit direction of a node on the globe. */
  private direction(i: number, out: Vector3): Vector3 {
    const p = this.layout.positions;
    return out.set(p[3 * i] as number, p[3 * i + 1] as number, p[3 * i + 2] as number).normalize();
  }

  /** Camera distance from the look-at point at which the whole globe, or the whole flat cloud, just fits. */
  private framingDistance(includeIsland: boolean): number {
    const aspect = Math.max(this.camera.aspect, 0.3);
    const t = Math.tan((FOV * Math.PI) / 360);
    if (this.mode === 'globe') {
      const half = Math.atan(t * Math.min(1, aspect));
      // On a tall, narrow screen (a phone) the panels leave the width free, so the globe may fill more of it.
      const margin = aspect < 1 ? 1.2 : GLOBE_FIT_MARGIN;
      return this.layout.outerRadius / Math.sin(half / margin) - this.layout.radius;
    }
    const b = includeIsland ? this.graph.all : this.graph.cloud;
    return Math.max((b.maxY - b.minY) / 2 / t, (b.maxX - b.minX) / 2 / (t * aspect)) * FIT_MARGIN;
  }

  /** Frames the genre cloud, or everything when the unconnected genres are shown. */
  fitHome(includeIsland = false): void {
    this.fitDistance = this.framingDistance(includeIsland);
    if (this.mode === 'globe') {
      this.globeRig.limits.maxDistance = this.fitDistance * 1.7;
      this.globeRig.setView(this.home, this.fitDistance, 0.22, NORTH);
      return;
    }
    const b = includeIsland ? this.graph.all : this.graph.cloud;
    this.flatRig.setView((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, this.fitDistance);
  }

  /**
   * Flies the camera to frame the genre cloud. With the unconnected genres shown the flat map frames everything;
   * the globe turns to the far side, where those genres sit.
   */
  flyHome(includeIsland: boolean): void {
    if (this.mode === 'globe') {
      const far = includeIsland ? this.layout.islandDir : null;
      if (far) this.globeRig.flyTo(this.tmpDir.set(far[0], far[1], far[2]), this.fitDistance * 0.7, 0.3);
      else this.globeRig.flyTo(this.home, this.fitDistance, 0.22);
      return;
    }
    const b = includeIsland ? this.graph.all : this.graph.cloud;
    const d = this.framingDistance(includeIsland);
    this.flatRig.flyTo((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, d);
  }

  setReducedMotion(on: boolean): void {
    this.reduced = on;
    this.flatRig.reducedMotion = on;
    this.globeRig.reducedMotion = on;
    this.shared.uPulse.value = on ? 0 : 1;
    this.invalidate();
  }

  setBloom(on: boolean): void {
    this.bloomOn = on;
    this.invalidate();
  }

  setBloomStrength(v: number): void {
    this.bloomStrength = v;
    this.invalidate();
  }

  /** Auto adapts the render scale to the camera and the frame time; High and Low are fixed. */
  setQuality(q: Quality): void {
    if (q === this.quality) return;
    this.quality = q;
    this.gov = initialGovernor();
    this.resize();
  }

  setMono(on: boolean): void {
    this.shared.uMono.value = on ? 1 : 0;
    this.renderer.setClearColor(on ? 0x050505 : GROUND, 1);
    this.invalidate();
  }

  setHideIsland(hide: boolean): void {
    this.shared.uHideIsland.value = hide ? 1 : 0;
    this.invalidate();
  }

  setEdgeTypeOn(type: number, on: boolean): void {
    this.shared.uTypeOn.value[type] = on ? 1 : 0;
    this.invalidate();
  }

  setCutoffT(t: number): void {
    this.shared.uCutoffT.value = t;
    this.invalidate(true);
  }

  /** Changes the colour lens; colours cross-fade on the GPU over a short time (immediately with reduced motion). */
  setLens(lens: Lens): void {
    const tex = this.textures;
    const first = this.lens === null;
    if (!first) {
      // Freeze what is on screen as the "from" colours, then fill the new ones.
      const m = this.colourMix;
      if (m < 1) {
        for (let i = 0; i < tex.colAData.length; i++) {
          tex.colAData[i] = Math.round((tex.colAData[i] as number) * (1 - m) + (tex.colBData[i] as number) * m);
        }
      } else tex.colAData.set(tex.colBData);
    }
    fillColours(lens, this.graph, tex.colBData);
    if (first) tex.colAData.set(tex.colBData);
    tex.colA.needsUpdate = true;
    tex.colB.needsUpdate = true;
    this.lens = lens;
    this.colourMix = first || this.reduced ? 1 : 0;
    this.shared.uMix.value = this.colourMix;
    this.invalidate();
  }

  /**
   * Highlights a set of nodes with their neighbours and edges, and dims the rest. Nodes linked to two or more
   * members are drawn stronger than those linked to one. An empty list clears the selection.
   */
  setSelectionSet(nodes: readonly number[]): void {
    this.untag();
    this.selection = [...nodes];
    if (nodes.length > 0) {
      this.tagged = markSelection(this.graph, nodes, this.textures.stateData);
      this.textures.state.needsUpdate = true;
      this.shared.uHasSel.value = 1;
    }
    const drawn = selectionEdges(this.graph, nodes);
    this.truncated = drawn.truncated;
    this.selEdges.set(drawn.edges);
    if (this.reduced) this.dimT = nodes.length > 0 ? 1 : 0;
    this.invalidate();
  }

  /** The last selection has more edges than are drawn (see SELECTION_EDGE_CAP). */
  get edgesTruncated(): boolean {
    return this.truncated;
  }

  private untag(): void {
    for (const i of this.tagged) this.textures.stateData[i] = 0;
    if (this.tagged.length) this.textures.state.needsUpdate = true;
    this.tagged = [];
  }

  setHover(node: number): void {
    if (node === this.lastHover) return;
    this.lastHover = node;
    this.shared.uHover.value = node;
    this.renderer.domElement.style.cursor = node >= 0 ? 'pointer' : '';
    this.events.onHover(node);
    this.invalidate();
  }

  /** Screen position in css pixels of a node, and whether it can be seen: in front of the camera and, on the globe, not behind it. */
  project(i: number, out: { x: number; y: number }): boolean {
    const d = this.textures.pos.image.data as Float32Array;
    const v = this.tmpV.set(d[4 * i] as number, d[4 * i + 1] as number, d[4 * i + 2] as number);
    let seen = true;
    if (this.mode === 'globe') {
      const c = this.camera.position;
      seen = facing(v.x, v.y, v.z, c.x, c.y, c.z, this.layout.bodyRadius) > 0.5;
    }
    v.project(this.camera);
    out.x = (v.x * 0.5 + 0.5) * this.cssW;
    out.y = (-v.y * 0.5 + 0.5) * this.cssH;
    return seen && v.z < 1 && v.z > -1;
  }

  /** Flies to a node, from `distance` (default: close in), and, on the globe, tilted by `tilt` so its surroundings stand out. */
  flyToNode(i: number, distance?: number, tilt?: number): void {
    if (!(i >= 0 && i < this.graph.count)) return;
    const d = distance ?? Math.min(this.rig.distance, this.fitDistance * 0.2);
    if (this.mode === 'globe') {
      this.globeRig.flyTo(this.direction(i, this.tmpDir), d, tilt);
      return;
    }
    this.flatRig.flyTo(this.graph.nodes.x[i] as number, this.graph.nodes.y[i] as number, d);
  }

  resize(): void {
    const r = this.host.getBoundingClientRect();
    this.cssW = Math.max(1, Math.round(r.width));
    this.cssH = Math.max(1, Math.round(r.height));
    this.baseRatio = pixelRatioFor(this.quality, window.devicePixelRatio || 1);
    this.renderer.setPixelRatio(this.baseRatio);
    this.renderer.setSize(this.cssW, this.cssH, false);
    this.renderer.domElement.style.width = `${this.cssW}px`;
    this.renderer.domElement.style.height = `${this.cssH}px`;
    const bw = this.renderer.domElement.width;
    const bh = this.renderer.domElement.height;
    this.camera.aspect = this.cssW / this.cssH;
    this.camera.updateProjectionMatrix();
    this.shared.uProjY.value = this.camera.projectionMatrix.elements[5] as number;
    this.picker.setView(this.baseRatio, bw, bh);
    if (this.bloom) this.bloom.setSize(bw, bh);
    this.applyScale(this.scale);
    if (this.fitPending) this.fitHome(this.shared.uHideIsland.value < 0.5);
    this.invalidate(true);
  }

  /** Sets the share of the allocated resolution that is drawn, and the shader uniforms that depend on pixel size. */
  private applyScale(scale: number): void {
    this.scale = scale;
    const bw = this.renderer.domElement.width * scale;
    const bh = this.renderer.domElement.height * scale;
    this.shared.uViewport.value.set(bw, bh);
    this.shared.uPxToNdc.value.set(2 / bw, 2 / bh);
    this.shared.uPxRatio.value = this.baseRatio * scale;
  }

  /** Marks the picture as changed and makes sure a frame follows. `moving` also keeps resolution reduced until the view settles. */
  invalidate(moving = false): void {
    this.dirty = true;
    if (moving) this.lastMove = performance.now();
    this.arm();
  }

  private demand(now: number): FrameDemand {
    const moving = isActive(now, this.lastMove) || this.rig.animating;
    return {
      hidden: document.hidden,
      dirty: this.dirty || this.needsSettle,
      active: moving || this.colourMix < 1 || this.dimT !== (this.selection.length > 0 ? 1 : 0),
      pulsing: this.selection.length > 0 && !this.reduced,
    };
  }

  /** Asks for the next frame if one is wanted: at once, or after the wait the scheduler gives. */
  private arm(): void {
    if (this.raf !== 0 || this.timer !== 0 || document.hidden) return;
    const now = performance.now();
    const wait = nextDelay(this.demand(now), now - this.lastDraw);
    if (wait === null) return;
    // Short waits are left to requestAnimationFrame (the frame is skipped until due); a timer is only worth
    // it for the long gaps between pulse frames, and it is set early so timer jitter cannot cost a whole frame.
    if (wait > 24) {
      this.timer = window.setTimeout(() => {
        this.timer = 0;
        this.raf = requestAnimationFrame(this.frame);
      }, wait - 12);
    } else {
      this.raf = requestAnimationFrame(this.frame);
    }
  }

  private cancelFrame(): void {
    if (this.raf !== 0) cancelAnimationFrame(this.raf);
    if (this.timer !== 0) clearTimeout(this.timer);
    this.raf = 0;
    this.timer = 0;
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    if (document.hidden) return;
    const since = now - this.lastDraw;
    const demand = this.demand(now);
    if (!shouldDraw(demand, since)) {
      this.arm();
      return;
    }
    const moving = isActive(now, this.lastMove) || this.rig.animating;
    // Frame gaps are only meaningful between back to back frames, not after an idle spell.
    const continuous = since < 100;
    if (continuous && moving) {
      this.gov = stepGovernor(this.gov, { quality: this.quality, moving, frameMs: since, budgetMs: 1000 / MAX_FPS });
    }
    const scale = renderScale(this.quality, moving, this.gov);
    if (scale !== this.scale) this.applyScale(scale);
    this.needsSettle = scale < 1;
    this.dirty = false;
    const dt = continuous ? since / 1000 : 1 / 60;
    this.lastDraw = now;
    this.lastSince = continuous ? since : 0;
    this.time += dt;
    const t0 = this.probe.start();
    this.update(dt);
    this.probe.end('update', t0);
    this.renderFrame();
    this.drawn++;
    this.probe.frame(now);
    this.arm();
  };

  private update(dt: number): void {
    const s = this.shared;
    s.uTime.value = this.time;
    this.rig.update(dt);
    const cam = this.camera;
    s.uProjY.value = cam.projectionMatrix.elements[5] as number;
    s.uPxPerUnit.value = (this.cssH * 0.5 * s.uProjY.value) / this.rig.distance;
    const zoom = this.fitDistance / this.rig.distance;
    const lod = lodFor(zoom, this.graph.count);
    s.uGenreShare.value = lod.genreShare;
    s.uArtistShare.value = lod.artistShare;
    s.uMinEdgePx.value = lod.minEdgePx;
    const near = this.fitDistance * 0.34;
    const far = this.fitDistance * 0.6;
    const x = Math.min(Math.max((far - this.rig.distance) / (far - near), 0), 1);
    s.uArtistInf.value = x * x * (3 - 2 * x);
    const dz = Math.min(Math.max((this.fitDistance - this.rig.distance) / (this.fitDistance * 0.5), 0), 1);
    s.uDust.value = 0.45 + 0.55 * dz * dz * (3 - 2 * dz);
    s.uEdgeGain.value = Math.min(Math.max(Math.pow(this.fitDistance / this.rig.distance, 0.4), 0.8), 1.7);

    if (this.colourMix < 1) {
      this.colourMix = Math.min(1, this.colourMix + dt / COLOUR_FADE_SECONDS);
      const e = this.colourMix;
      s.uMix.value = e * e * (3 - 2 * e);
    }
    const goal = this.selection.length > 0 ? 1 : 0;
    if (this.dimT !== goal) {
      const step = dt / SELECT_FADE_SECONDS;
      this.dimT = goal > this.dimT ? Math.min(goal, this.dimT + step) : Math.max(goal, this.dimT - step);
      if (this.dimT === 0 && this.selection.length === 0) s.uHasSel.value = 0;
    }
    s.uDim.value = 1 + (DIM_NODES - 1) * this.dimT;
    s.uDimEdges.value = 1 + (DIM_EDGES - 1) * this.dimT;
  }

  private renderFrame(): void {
    const r = this.renderer;
    r.info.reset();
    const post = postSettings(this.quality, this.scale, this.bloomOn);
    if (!this.bloom) this.bloom = new Bloom(r.domElement.width, r.domElement.height, post.samples);
    this.bloom.setSamples(post.samples);
    const q = this.probe.gpuBegin();
    const t0 = this.probe.start();
    this.bloom.render(r, this.scene, this.camera, { scale: this.scale, bloomLevel: post.bloomLevel, strength: this.bloomStrength });
    this.probe.end('render', t0);
    this.probe.gpuEnd(q);
    this.probe.poll();
  }

  /**
   * Renders frames back to back and waits for the GPU (by reading a pixel back), returning ms per frame.
   * Independent of the frame scheduler and of browser throttling; debug use only.
   */
  benchmark(frames: number): { msPerFrame: number; calls: number } {
    const gl = this.renderer.getContext();
    const px = new Uint8Array(4);
    this.renderFrame();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) {
      this.shared.uTime.value += 0.016;
      this.renderFrame();
    }
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return { msPerFrame: (performance.now() - t0) / frames, calls: this.renderer.info.render.calls };
  }

  private reportStats(): void {
    const drawn = this.drawn;
    this.drawn = 0;
    this.events.onStats?.({
      fps: drawn * 2,
      frameMs: this.lastSince,
      calls: this.renderer.info.render.calls,
      hidden: document.hidden,
      idle: drawn === 0,
      scale: this.scale,
      ratio: this.baseRatio,
    });
  }

  /** Renderer memory counters, for leak checks while profiling. */
  renderInfo(): { geometries: number; textures: number; programs: number } {
    const info = this.renderer.info;
    return { geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs?.length ?? 0 };
  }

  /**
   * Picks run off the frame loop on a timer, so they never wait for a frame. Hover picks are spaced out, skipped
   * while the pointer drags and wait for the camera to be still; clicks go through at once.
   */
  private queuePick(delay: number): void {
    if (this.pickTimer !== 0) return;
    this.pickTimer = window.setTimeout(() => {
      this.pickTimer = 0;
      this.runPick();
    }, delay);
  }

  private runPick(): void {
    if (this.picker.inFlight) {
      this.queuePick(16);
      return;
    }
    const now = performance.now();
    const ratio = this.baseRatio;
    const bw = this.renderer.domElement.width;
    const bh = this.renderer.domElement.height;
    if (this.clickPending) {
      const p = this.clickPending;
      this.clickPending = null;
      this.lastPick = now;
      void this.picker.pick(this.renderer, this.camera, p.x * ratio, p.y * ratio, bw, bh).then((id) => {
        if (id !== null) this.events.onClick(id, p.additive);
      });
    } else if (this.hoverWanted && !this.dragging) {
      if (isActive(now, this.lastMove) || this.rig.animating || now - this.lastPick < PICK_GAP_MS) {
        this.queuePick(PICK_RETRY_MS);
        return;
      }
      this.hoverWanted = false;
      this.lastPick = now;
      void this.picker.pick(this.renderer, this.camera, this.hoverX * ratio, this.hoverY * ratio, bw, bh).then((id) => {
        if (id !== null && !this.dragging) this.setHover(id);
      });
    }
  }

  dispose(): void {
    this.cancelFrame();
    clearTimeout(this.pickTimer);
    clearInterval(this.statTimer);
    window.removeEventListener('pointerup', this.onPointerUp);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.stopPointer();
    this.bloom?.dispose();
    this.renderer.dispose();
  }
}
