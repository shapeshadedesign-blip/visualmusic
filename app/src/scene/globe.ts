import type { Graph } from '../data/graph';
import { NODE_FLAG_ISLAND } from '../data/types';

/** Era (the z of the flat layout) becomes height above the surface: map units of height per unit of z. */
export const ALTITUDE_PER_Z = 0.16;
/** Angle from the front pole to the edge of the main cloud, and to the far edge of the outliers. */
const CLOUD_ANGLE = (135 * Math.PI) / 180;
const FAR_ANGLE = (176 * Math.PI) / 180;
/** Share of the non-island nodes that lie inside the main cloud's reference radius. */
const CLOUD_SHARE = 0.98;

export interface GlobeLayout {
  /** Radius of the surface the nodes stand on (nodes at era 0). */
  radius: number;
  /** Radius of the dark globe drawn under the nodes: below the lowest of them. */
  bodyRadius: number;
  /** Radius of the highest node. */
  outerRadius: number;
  /** x, y, z of every node in globe space (3 floats each). */
  positions: Float32Array;
  /** Unit direction of the unconnected genres' centre, or null when there are none. */
  islandDir: [number, number, number] | null;
}

/**
 * Angle from the front pole for a flat-layout distance r from the cloud's centre. Equal-area (Lambert azimuthal)
 * inside the main cloud, so the density of the flat map carries over to the sphere; beyond it a soft curve that
 * leaves the far outliers, such as the unconnected genres, in a cap on the back of the globe.
 */
export function polarAngle(r: number, refRadius: number): number {
  if (refRadius <= 0) return 0;
  if (r <= refRadius) return 2 * Math.asin(Math.min(1, (r / refRadius) * Math.sin(CLOUD_ANGLE / 2)));
  return CLOUD_ANGLE + (FAR_ANGLE - CLOUD_ANGLE) * (1 - Math.exp(-(r - refRadius) / (0.6 * refRadius)));
}

/**
 * Wraps the flat layout round a sphere. The centre of the cloud goes to the +z pole, and a direction in the plane
 * keeps its bearing (x to the right, y up, seen from outside), so the front of the globe reads like the flat map.
 */
export function layoutGlobe(g: Graph): GlobeLayout {
  const n = g.nodes;
  const cx = (g.cloud.minX + g.cloud.maxX) / 2;
  const cy = (g.cloud.minY + g.cloud.maxY) / 2;
  const radii = new Float32Array(g.count);
  let kept = 0;
  for (let i = 0; i < g.count; i++) {
    if (((n.flags[i] as number) & NODE_FLAG_ISLAND) === 0) radii[kept++] = Math.hypot((n.x[i] as number) - cx, (n.y[i] as number) - cy);
  }
  const sorted = radii.subarray(0, kept).sort();
  const ref = kept > 0 ? (sorted[Math.min(kept - 1, Math.floor(kept * CLOUD_SHARE))] as number) : 1;
  const radius = ref / (2 * Math.sin(CLOUD_ANGLE / 2));
  let zMin = 0;
  let zMax = 0;
  for (let i = 0; i < g.count; i++) {
    zMin = Math.min(zMin, n.z[i] as number);
    zMax = Math.max(zMax, n.z[i] as number);
  }
  const bodyRadius = Math.max(radius * 0.2, radius + zMin * ALTITUDE_PER_Z - radius * 0.012);

  const positions = new Float32Array(g.count * 3);
  let ix = 0;
  let iy = 0;
  let iz = 0;
  let islands = 0;
  for (let i = 0; i < g.count; i++) {
    const dx = (n.x[i] as number) - cx;
    const dy = (n.y[i] as number) - cy;
    const theta = polarAngle(Math.hypot(dx, dy), ref);
    const phi = Math.atan2(dy, dx);
    const s = Math.sin(theta);
    const ux = s * Math.cos(phi);
    const uy = s * Math.sin(phi);
    const uz = Math.cos(theta);
    const rho = radius + (n.z[i] as number) * ALTITUDE_PER_Z;
    positions[3 * i] = ux * rho;
    positions[3 * i + 1] = uy * rho;
    positions[3 * i + 2] = uz * rho;
    if (((n.flags[i] as number) & NODE_FLAG_ISLAND) !== 0) {
      ix += ux;
      iy += uy;
      iz += uz;
      islands++;
    }
  }
  const len = Math.hypot(ix, iy, iz);
  const islandDir: [number, number, number] | null = islands > 0 && len > 1e-6 ? [ix / len, iy / len, iz / len] : null;
  return { radius, bodyRadius, outerRadius: radius + zMax * ALTITUDE_PER_Z, positions, islandDir };
}

/** Flat-layout positions in the same shape as the globe's: x, y, and era stretched so layers show through a tilt. */
export function flatPositions(g: Graph, zScale: number): Float32Array {
  const out = new Float32Array(g.count * 3);
  for (let i = 0; i < g.count; i++) {
    out[3 * i] = g.nodes.x[i] as number;
    out[3 * i + 1] = g.nodes.y[i] as number;
    out[3 * i + 2] = (g.nodes.z[i] as number) * zScale;
  }
  return out;
}

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * How visible a point is from a camera: 1 in front of the globe's horizon, 0 behind the globe, a short fade
 * between. The same formula as `globeFacing` in the shaders (shaders/common.ts), which hide the far side with it.
 */
export function facing(px: number, py: number, pz: number, cx: number, cy: number, cz: number, bodyRadius: number): number {
  const rho = Math.hypot(px, py, pz);
  const cd = Math.hypot(cx, cy, cz);
  if (rho === 0 || cd === 0) return 1;
  const horizon = (bodyRadius * bodyRadius) / (rho * cd);
  const s = (px * cx + py * cy + pz * cz) / (rho * cd) - horizon;
  return smooth(-0.02, 0.12, s / Math.sqrt(Math.max(1 - horizon * horizon, 0.0025)));
}
