import type { ColumnMeta, Dtype, EdgeColumns, FileMeta, Manifest, NodeColumns, RawBundle } from './types';

type TypedArray = Float32Array | Int16Array | Uint16Array | Uint8Array | Int32Array | Uint32Array;

const CTORS: Record<Dtype, { new (b: ArrayBuffer, o: number, l: number): TypedArray; BYTES_PER_ELEMENT: number }> = {
  float32: Float32Array,
  int16: Int16Array,
  uint16: Uint16Array,
  uint8: Uint8Array,
  int32: Int32Array,
  uint32: Uint32Array,
};

/** Wraps one manifest column as a typed array view over the buffer, without copying. */
export function viewColumn(buffer: ArrayBuffer, col: ColumnMeta): TypedArray {
  const ctor = CTORS[col.dtype];
  if (!ctor) throw new Error(`Column ${col.name}: unknown dtype ${String(col.dtype)}`);
  const size = ctor.BYTES_PER_ELEMENT;
  if (col.byteOffset % size !== 0) {
    throw new Error(`Column ${col.name}: byte offset ${col.byteOffset} is not a multiple of ${size}`);
  }
  if (col.byteOffset + col.length * size > buffer.byteLength) {
    throw new Error(`Column ${col.name}: runs past the end of the file (${buffer.byteLength} bytes)`);
  }
  return new ctor(buffer, col.byteOffset, col.length);
}

function columnsOf(file: FileMeta, buffer: ArrayBuffer): Map<string, TypedArray> {
  if (!file.columns) throw new Error(`${file.name}: manifest lists no columns`);
  if (buffer.byteLength !== file.bytes) {
    throw new Error(`${file.name}: expected ${file.bytes} bytes, got ${buffer.byteLength}`);
  }
  const out = new Map<string, TypedArray>();
  for (const col of file.columns) out.set(col.name, viewColumn(buffer, col));
  return out;
}

function take<T extends TypedArray>(cols: Map<string, TypedArray>, name: string, ctor: { new (...a: never[]): T }, length: number): T {
  const a = cols.get(name);
  if (!a) throw new Error(`Missing column ${name}`);
  if (!(a instanceof ctor)) throw new Error(`Column ${name} has an unexpected type`);
  if (a.length !== length) throw new Error(`Column ${name}: expected ${length} rows, got ${a.length}`);
  return a;
}

export function decodeNodes(file: FileMeta, buffer: ArrayBuffer): NodeColumns {
  const cols = columnsOf(file, buffer);
  const n = file.rows;
  return {
    x: take(cols, 'x', Float32Array, n),
    y: take(cols, 'y', Float32Array, n),
    z: take(cols, 'z', Float32Array, n),
    size: take(cols, 'size', Float32Array, n),
    year: take(cols, 'year', Int16Array, n),
    degree: take(cols, 'degree', Uint16Array, n),
    family: take(cols, 'family', Uint8Array, n),
    kind: take(cols, 'kind', Uint8Array, n),
    yearKind: take(cols, 'yearKind', Uint8Array, n),
    flags: take(cols, 'flags', Uint8Array, n),
    depth: take(cols, 'depth', Uint8Array, n),
    parent: take(cols, 'parent', Int32Array, n),
    anchor: take(cols, 'anchor', Int32Array, n),
  };
}

export function decodeEdges(file: FileMeta, buffer: ArrayBuffer, nodeCount: number): EdgeColumns {
  const cols = columnsOf(file, buffer);
  const m = file.rows;
  const edges: EdgeColumns = {
    pairs: take(cols, 'pairs', Uint32Array, m * 2),
    type: take(cols, 'type', Uint8Array, m),
    sources: take(cols, 'sources', Uint8Array, m),
    flags: take(cols, 'flags', Uint8Array, m),
  };
  for (let i = 0; i < edges.pairs.length; i++) {
    if ((edges.pairs[i] as number) >= nodeCount) throw new Error(`Edge endpoint ${edges.pairs[i]} is outside the node range`);
  }
  return edges;
}

export function decodeBundle(manifest: Manifest, nodesBuf: ArrayBuffer, edgesBuf: ArrayBuffer): RawBundle {
  const nodesFile = manifest.files.find((f) => f.name === 'nodes.bin');
  const edgesFile = manifest.files.find((f) => f.name === 'edges.bin');
  if (!nodesFile || !edgesFile) throw new Error('Manifest does not list nodes.bin and edges.bin');
  const nodes = decodeNodes(nodesFile, nodesBuf);
  const edges = decodeEdges(edgesFile, edgesBuf, nodesFile.rows);
  return { manifest, nodes, edges };
}
