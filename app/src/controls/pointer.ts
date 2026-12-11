import { Vector2 } from 'three';
import { twoFingerStep } from './gesture';
import type { ViewRig } from './viewRig';

export interface PointerHandlers {
  /** Pointer moved over the canvas without dragging (css pixels). */
  onHover(x: number, y: number): void;
  onLeave(): void;
  /** A click that did not drag. `additive` is true when it was made with Shift held (and no other modifier), to add to a selection. */
  onClick(x: number, y: number, additive: boolean): void;
}

const DRAG_THRESHOLD = 4;

/** Drag to pan, wheel or pinch to zoom at the cursor, right-drag, middle-drag or shift-drag to tilt and spin; with two fingers, twist to spin and drag up or down together to tilt. A shift-click that does not drag is an additive click. */
export function attachPointerControls(el: HTMLElement, rig: Pick<ViewRig, 'pan' | 'zoomAt' | 'rotate'>, handlers: PointerHandlers): () => void {
  const pointers = new Map<number, { x: number; y: number }>();
  let mode: 'none' | 'pan' | 'tilt' | 'pinch' = 'none';
  let downX = 0;
  let downY = 0;
  let moved = false;
  let additive = false;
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
    el.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      downX = e.clientX;
      downY = e.clientY;
      moved = false;
      additive = e.button === 0 && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
      mode = e.button === 2 || e.button === 1 || e.shiftKey || e.altKey || e.ctrlKey ? 'tilt' : 'pan';
    } else if (pointers.size === 2) {
      mode = 'pinch';
      moved = true;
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
      const mid = ndc((after[0].x + after[1].x) / 2, (after[0].y + after[1].y) / 2);
      if (step.zoom !== 1) rig.zoomAt(step.zoom, mid.x, mid.y);
      if (step.dTilt !== 0 || step.dYaw !== 0) rig.rotate(step.dTilt, step.dYaw);
      return;
    }
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!moved && Math.hypot(e.clientX - downX, e.clientY - downY) > DRAG_THRESHOLD) moved = true;
    if (!moved) return;
    if (mode === 'pan') rig.pan(ndc(e.clientX - dx, e.clientY - dy, 0), ndc(e.clientX, e.clientY, 1));
    else if (mode === 'tilt') rig.rotate(-dy * 0.006, dx * 0.006);
  };

  const up = (e: PointerEvent): void => {
    const had = pointers.delete(e.pointerId);
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    if (had && pointers.size === 0) {
      if (!moved && e.button === 0 && (mode === 'pan' || (mode === 'tilt' && additive))) handlers.onClick(e.clientX - rect().left, e.clientY - rect().top, additive);
      mode = 'none';
    } else if (pointers.size === 1) {
      mode = 'pan';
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
