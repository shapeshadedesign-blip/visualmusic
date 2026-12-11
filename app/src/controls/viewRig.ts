/** What the pointer controls need from a camera rig, whether it moves over a flat map or round a globe. */
export interface ViewRig {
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
  /** Eases towards goals. dt in seconds. */
  update(dt: number): void;
}
