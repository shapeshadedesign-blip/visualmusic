/** What the pointer controls need from a camera rig, whether it moves over a flat map or round a globe. */
export interface ViewRig {
  /**
   * What a plain one-pointer drag does: 'pan' drags the map or globe under the pointer, 'orbit' spins and tilts the
   * view about the point in the middle. The other action is on right-, middle- or modifier-drag.
   */
  readonly dragMode: 'pan' | 'orbit';
  /** Distance from the camera to the point it looks at. */
  distance: number;
  reducedMotion: boolean;
  /** Called whenever the view or its goal changes, so the scene can draw and the labels can follow. */
  onChange: (() => void) | null;
  /** True while an ease towards a goal distance or a fly-to is still running. */
  readonly animating: boolean;
  /** Drags the map or globe so the point that was under `from` is under `to` (normalised device coordinates). */
  pan(from: { x: number; y: number }, to: { x: number; y: number }): void;
  /** Zoom by a factor (above 1 zooms in), keeping the point under the cursor fixed. */
  zoomAt(factor: number, ndcX: number, ndcY: number): void;
  /** Tilt and turn the view. */
  rotate(dTilt: number, dYaw: number): void;
  /**
   * Keeps the view moving after a drag is let go, slowing under friction. For 'pan' the speeds are ndc per second,
   * carried on from the point `at` where the pointer let go; for 'rotate' they are tilt and turn in radians per second.
   * Does nothing under reduced motion.
   */
  fling(kind: 'pan' | 'rotate', a: number, b: number, at?: { x: number; y: number }): void;
  /** Ends any fling at once (a new touch of the map). */
  stopFling(): void;
  /** Eases towards goals. dt in seconds. */
  update(dt: number): void;
}
