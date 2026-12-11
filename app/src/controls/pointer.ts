import { Vector2 } from 'three';
import { dragAction, twoFingerStep } from './gesture';
import { VelocityTracker } from './inertia';
import type { ViewRig } from './viewRig';

export interface PointerHandlers {
  /** Pointer moved over the canvas without dragging (css pixels). */
  onHover(x: number, y: number): void;
  onLeave(): void;
  /** A click that did not drag. `additive` is true when it was made with Shift held (and no other modifier), to add to a selection. */
  onClick(x: number, y: number, additive: boolean): void;
}

const DRAG_THRESHOLD = 4;
/** Which way a sideways drag spins the view; chosen so the map follows the pointer. */
const ORBIT_SIGN = 1;
/** Radians of tilt or turn per pixel of drag. */
const RADIANS_PER_PIXEL = 0.006;

/**
 * Wheel or pinch to zoom at the cursor. A plain drag pans (the globe) or orbits (the flat map); right-drag, middle-drag
 * or shift-drag does the other. With two fingers on the globe, twist to spin and drag up or down together to tilt; on the
 * flat map two fingers drag it along and twist spins it. A shift-click that does not drag is an additive click. */
export function attachPointerControls(el: HTMLElement, rig: Pick<ViewRig, 'pan' | 'zoomAt' | 'rotate' | 'dragMode' | 'fling' | 'stopFling'>, handlers: PointerHandlers): () => void {
  const pointers = new Map<number, { x: number; y: number }>();
  // 'main' is a plain drag (pan or orbit, whichever the view uses) and 'other' is the alternative on right-drag and modifiers.
  let mode: 'none' | 'main' | 'other' | 'pinch' = 'none';
  let downX = 0;
  let downY = 0;
  let moved = false;
  let additive = false;
  const velocity = new VelocityTracker();
  let dragging: 'pan' | 'orbit' | null = null;
  // The canvas fills the window; measuring it on every pointer move would force a layout after each label update.
  let box = el.getBoundingClientRect();
  const measure = new ResizeObserver(() => (box = el.getBoundingClientRect()));
  measure.observe(el);
  const rect = (): DOMRect => box;
  // Two scratch vectors: pointer moves arrive at display rate, so they must not allocate.
  const scratch = [new Vector2(), new Vector2()];
  const ndc = (x: number, y: number, slot = 0): Vector2 => {
    const r = rect();
    return (scratch[slot] as Vector2).set(((x - r.left) / r.width) * 2 - 1, -(((y - r.top) / r.height) * 2 - 1));
  };

  const down = (e: PointerEvent): void => {
    rig.stopFling();
    el.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      downX = e.clientX;
      downY = e.clientY;
      moved = false;
      additive = e.button === 0 && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
      mode = e.button === 2 || e.button === 1 || e.shiftKey || e.altKey || e.ctrlKey ? 'other' : 'main';
      velocity.reset();
      dragging = null;
    } else if (pointers.size === 2) {
      mode = 'pinch';
      moved = true;
      dragging = null;
    }
  };

  const move = (e: PointerEvent): void => {
    const prev = pointers.get(e.pointerId);
    if (!prev) {
      handlers.onHover(e.clientX - rect().left, e.clientY - rect().top);
      return;
    }
    if (mode === 'pinch' && pointers.size === 2) {
      // Two fingers: pinch zooms at the middle, twisting turns, and dragging both up or down tilts. One finger pans.
      const before = [...pointers.values()].map((p) => ({ x: p.x, y: p.y })) as [{ x: number; y: number }, { x: number; y: number }];
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const after = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const step = twoFingerStep(before, after);
      const mx = (after[0].x + after[1].x) / 2;
      const my = (after[0].y + after[1].y) / 2;
      const mid = ndc(mx, my);
      if (step.zoom !== 1) rig.zoomAt(step.zoom, mid.x, mid.y);
      if (rig.dragMode === 'orbit') {
        // The flat map turns under one finger, so two fingers drag it along; twisting still spins it.
        const px = (before[0].x + before[1].x) / 2;
        const py = (before[0].y + before[1].y) / 2;
        if (px !== mx || py !== my) rig.pan(ndc(px, py, 0), ndc(mx, my, 1));
        if (step.dYaw !== 0) rig.rotate(0, step.dYaw);
      } else if (step.dTilt !== 0 || step.dYaw !== 0) rig.rotate(step.dTilt, step.dYaw);
      return;
    }
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!moved && Math.hypot(e.clientX - downX, e.clientY - downY) > DRAG_THRESHOLD) moved = true;
    if (!moved) return;
    dragging = dragAction(mode === 'main', rig.dragMode);
    velocity.add(performance.now(), e.clientX, e.clientY);
    if (dragging === 'orbit') rig.rotate(-dy * RADIANS_PER_PIXEL, ORBIT_SIGN * dx * RADIANS_PER_PIXEL);
    else rig.pan(ndc(e.clientX - dx, e.clientY - dy, 0), ndc(e.clientX, e.clientY, 1));
  };

  // Let go of a moving drag: the view carries on the way the pointer was going and slows down.
  const release = (e: PointerEvent): void => {
    const v = velocity.velocity(performance.now());
    if (!v) return;
    if (dragging === 'orbit') rig.fling('rotate', -v.y * RADIANS_PER_PIXEL, ORBIT_SIGN * v.x * RADIANS_PER_PIXEL);
    else rig.fling('pan', (v.x / rect().width) * 2, -(v.y / rect().height) * 2, { x: ndc(e.clientX, e.clientY, 0).x, y: ndc(e.clientX, e.clientY, 0).y });
  };

  const up = (e: PointerEvent): void => {
    const had = pointers.delete(e.pointerId);
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    if (had && pointers.size === 0) {
      if (moved && dragging !== null) release(e);
      if (!moved && e.button === 0 && (mode === 'main' || (mode === 'other' && additive))) handlers.onClick(e.clientX - rect().left, e.clientY - rect().top, additive);
      mode = 'none';
    } else if (pointers.size === 1) {
      mode = 'main';
      velocity.reset();
      dragging = null;
      const p = [...pointers.values()][0] as { x: number; y: number };
      downX = p.x;
      downY = p.y;
    }
  };

  const wheel = (e: WheelEvent): void => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const speed = e.ctrlKey ? 0.012 : 0.0016;
    const p = ndc(e.clientX, e.clientY);
    rig.zoomAt(Math.exp(-e.deltaY * unit * speed), p.x, p.y);
  };

  const leave = (): void => handlers.onLeave();
  const menu = (e: Event): void => e.preventDefault();

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', leave);
  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('contextmenu', menu);
  return () => {
    measure.disconnect();
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    el.removeEventListener('pointerleave', leave);
    el.removeEventListener('wheel', wheel);
    el.removeEventListener('contextmenu', menu);
  };
}
