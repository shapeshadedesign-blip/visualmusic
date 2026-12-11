/** Shapes of the data bundle (see public/data/README.md) and of the decoded graph. */

export type Dtype = 'float32' | 'int16' | 'uint16' | 'uint8' | 'int32' | 'uint32';

export interface ColumnMeta {
  name: string;
  dtype: Dtype;
  byteOffset: number;
  length: number;
}

export interface FileMeta {
  name: string;
  bytes: number;
  sha256: string;
  rows: number;
  columns?: ColumnMeta[];
}

/** A file the app may fetch on demand; the main files above are the only ones it needs to draw the map. */
export interface OptionalFileMeta {
  name: string;
  bytes: number;
  gzipBytes: number;
  sha256: string;
  rows: number;
  /** The bundle this file was built for: a short key and the checksums of nodes.bin, edges.bin and labels.json. */
  bundle: { key: string; sha256: Record<string, string> };
  description: string;
}

export interface FamilyMeta {
  index: number;
  name: string;
  /** 0 to 360, or null for the grey "Other" family. */
  hue: number | null;
  genres: number;
  artists: number;
  centroid: [number, number];
}

export interface EdgeTypeMeta {
  index: number;
  name: string;
  count: number;
  description: string;
}

export interface Manifest {
  format: string;
  formatVersion: number;
  attribution: string;
  counts: { nodes: number; genres: number; artists: number; edges: number };
  edgeTypes: EdgeTypeMeta[];
  yearKinds: { index: number; name: string }[];
  noYear: number;
  families: FamilyMeta[];
  bbox: { min: [number, number, number]; max: [number, number, number]; genreCloudRadius: number };
  zMap: { floorYear: number; preYear: number; postYear: number; preShare: number; span: number };
  files: FileMeta[];
  /** Files fetched only when a feature needs them (for example alternative artist names). Absent in older bundles. */
  optionalFiles?: OptionalFileMeta[];
}

export interface NodeColumns {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  size: Float32Array;
  year: Int16Array;
  degree: Uint16Array;
  family: Uint8Array;
  kind: Uint8Array;
  yearKind: Uint8Array;
  flags: Uint8Array;
  depth: Uint8Array;
  parent: Int32Array;
  anchor: Int32Array;
}

export interface EdgeColumns {
  /** Flattened (from, to) node indices; from is the older end. */
  pairs: Uint32Array;
  type: Uint8Array;
  sources: Uint8Array;
  flags: Uint8Array;
}

/** Edge type indices, fixed by the bundle format. */
export const EdgeType = {
  Subclass: 0,
  Subgenre: 1,
  StylisticOrigin: 2,
  Derivative: 3,
  Fusion: 4,
  GenreInfluence: 5,
  ArtistInfluence: 6,
  ArtistGenre: 7,
} as const;

export const KIND_GENRE = 0;
export const KIND_ARTIST = 1;
export const NODE_FLAG_ISLAND = 1;
export const YEAR_KIND_NONE = 0;
export const YEAR_KIND_SOURCE = 1;
export const YEAR_KIND_ARTIST = 2;
export const YEAR_KIND_INFERRED = 3;

export interface RawBundle {
  manifest: Manifest;
  nodes: NodeColumns;
  edges: EdgeColumns;
}
