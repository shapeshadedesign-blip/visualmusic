import type { Graph } from '../data/graph';
import { KIND_ARTIST } from '../data/types';
import type { Origins } from '../data/origins';
import { ALTITUDE_PER_Z, type GlobeLayout } from './globe';

const DEG = Math.PI / 180;
/** Where genres with no known origin (and none among their parents) go: open ocean, so it reads as "unknown". */
const UNKNOWN = { lat: -12, lon: -140 };
/** Angular spacing between genres sharing a place, at most, and the widest a crowd may spread. */
const GENRE_SPACING = 0.9 * DEG;
const GENRE_SPREAD = 25 * DEG;
/** The same for the artists round their genre. */
const ARTIST_SPACING = 0.3 * DEG;
const ARTIST_SPREAD = 12 * DEG;
const ARTIST_MIN = 0.5 * DEG;
const GOLDEN = 2.399963229728653;
const MAX_DEPTH = 64;

type Vec = [number, number, number];

/** Unit vector for a latitude and longitude, seen from outside with north up and east to the right at longitude 0. */
export function fromLatLon(lat: number, lon: number): Vec {
  const cl = Math.cos(lat * DEG);
  return [cl * Math.sin(lon * DEG), Math.sin(lat * DEG), cl * Math.cos(lon * DEG)];
}

/** The point `angle` radians from `c` along `bearing` (radians anticlockwise from east, as seen from outside). */
export function offsetOnSphere(c: Vec, angle: number, bearing: number): Vec {
  // East is the way round the polar axis; at the poles any direction will do.
  let ex = c[2];
  let ez = -c[0];
  const el = Math.hypot(ex, ez);
  if (el < 1e-9) {
    ex = 1;
    ez = 0;
  } else {
    ex /= el;
    ez /= el;
  }
  // North = c x east.
  const nx = c[1] * ez;
  const ny = c[2] * ex - c[0] * ez;
  const nz = -c[1] * ex;
  const cb = Math.cos(bearing);
  const sb = Math.sin(bearing);
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  return [c[0] * ca + (ex * cb + nx * sb) * sa, c[1] * ca + (0 * cb + ny * sb) * sa, c[2] * ca + (ez * cb + nz * sb) * sa];
}

/**
 * Spreads `members` in a crowd round `centre`, so that no two share a spot. A member's bearing is its direction in the
 * flat map from the crowd's middle, so genres of one style sit in one sector; its distance is set by its rank in
 * distance from that middle, so the crowd fills a disc evenly whatever the flat layout's clumps.
 */
function crowd(members: readonly number[], centre: Vec, x: Float32Array, y: Float32Array, spacing: number, spread: number, min: number, out: Vec[]): void {
  const n = members.length;
  if (n === 0) return;
  if (n === 1) {
    out[members[0] as number] = centre;
    return;
  }
  let mx = 0;
  let my = 0;
  for (const i of members) {
    mx += x[i] as number;
    my += y[i] as number;
  }
  mx /= n;
  my /= n;
  const order = members.map((i, k) => ({ i, k, d: Math.hypot((x[i] as number) - mx, (y[i] as number) - my) }));
  order.sort((a, b) => a.d - b.d || a.i - b.i);
  const step = Math.min(spacing, spread / Math.sqrt(n));
  order.forEach((m, rank) => {
    const dx = (x[m.i] as number) - mx;
    const dy = (y[m.i] as number) - my;
    // A member at the middle has no direction of its own: spread such members by the golden angle.
    const bearing = m.d < 1e-6 ? rank * GOLDEN : Math.atan2(dy, dx);
    out[m.i] = offsetOnSphere(centre, min + step * Math.sqrt(rank + 0.5), bearing);
  });
}

/**
 * Lays the nodes out on Earth: each genre at the place it began (or, with none known, at its nearest parent's), a
 * crowd where many share a place, and each artist round its main genre. Genres with no origin anywhere in their line
 * go to open ocean. Height above the surface is still the era. Radii and the island are those of `base`.
 */
export function layoutEarth(g: Graph, origins: Origins, base: GlobeLayout): GlobeLayout {
  const G = g.genreCount;
  const n = g.nodes;
  const own = new Int32Array(G).fill(-1);
  origins.nodes.forEach((node, k) => {
    if (node < G) own[node] = k;
  });

  // The origin row each genre uses: its own, else the nearest parent's in the spanning tree.
  const row = new Int32Array(G).fill(-2);
  const resolve = (start: number): number => {
    const trail: number[] = [];
    let cur = start;
    let found = -1;
    for (let depth = 0; depth < MAX_DEPTH && cur >= 0 && cur < G; depth++) {
      if ((row[cur] as number) !== -2) {
        found = row[cur] as number;
        break;
      }
      if ((own[cur] as number) >= 0) {
        found = own[cur] as number;
        trail.push(cur);
        break;
      }
      trail.push(cur);
      cur = n.parent[cur] as number;
    }
    for (const t of trail) row[t] = found;
    return found;
  };

  const groups = new Map<string, { centre: Vec; members: number[] }>();
  const unknown = fromLatLon(UNKNOWN.lat, UNKNOWN.lon);
  for (let i = 0; i < G; i++) {
    const r = (row[i] as number) !== -2 ? (row[i] as number) : resolve(i);
    const key = r >= 0 ? `${origins.lat[r]},${origins.lon[r]}` : 'unknown';
    let grp = groups.get(key);
    if (!grp) {
      grp = { centre: r >= 0 ? fromLatLon(origins.lat[r] as number, origins.lon[r] as number) : unknown, members: [] };
      groups.set(key, grp);
    }
    grp.members.push(i);
  }

  const dir = new Array<Vec>(g.count);
  for (const grp of groups.values()) crowd(grp.members, grp.centre, n.x, n.y, GENRE_SPACING, GENRE_SPREAD, 0, dir);

  // Artists: round the main genre, or with the unknowns when they have none.
  const byAnchor = new Map<number, number[]>();
  for (let i = G; i < g.count; i++) {
    const a = n.kind[i] === KIND_ARTIST ? (n.anchor[i] as number) : -1;
    const key = a >= 0 && a < G ? a : -1;
    const list = byAnchor.get(key);
    if (list) list.push(i);
    else byAnchor.set(key, [i]);
  }
  for (const [anchor, members] of byAnchor) {
    const centre = anchor >= 0 ? (dir[anchor] as Vec) : unknown;
    // Artists are placed against their genre's flat position, so that the same sectors repeat round every genre.
    const ox = anchor >= 0 ? (n.x[anchor] as number) : 0;
    const oy = anchor >= 0 ? (n.y[anchor] as number) : 0;
    const x = new Float32Array(g.count);
    const y = new Float32Array(g.count);
    for (const i of members) {
      x[i] = (n.x[i] as number) - ox;
      y[i] = (n.y[i] as number) - oy;
    }
    crowd(members, centre, x, y, ARTIST_SPACING, ARTIST_SPREAD, anchor >= 0 ? ARTIST_MIN : 0, dir);
  }

  const positions = new Float32Array(g.count * 3);
  let ix = 0;
  let iy = 0;
  let iz = 0;
  let islands = 0;
  for (let i = 0; i < g.count; i++) {
    const d = dir[i] ?? unknown;
    const rho = base.radius + (n.z[i] as number) * ALTITUDE_PER_Z;
    positions[3 * i] = d[0] * rho;
    positions[3 * i + 1] = d[1] * rho;
    positions[3 * i + 2] = d[2] * rho;
    if (i < G && ((n.flags[i] as number) & 1) !== 0) {
      ix += d[0];
      iy += d[1];
      iz += d[2];
      islands++;
    }
  }
  const len = Math.hypot(ix, iy, iz);
  // The unconnected genres are spread round the world when they have origins: only point at them when they are together.
  const islandDir: Vec | null = islands > 0 && len / islands > 0.4 ? [ix / len, iy / len, iz / len] : null;
  return { ...base, positions, islandDir };
}
