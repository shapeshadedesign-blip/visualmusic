import { describe, expect, it } from 'vitest';
import { decodeBundle, decodeEdges, decodeNodes, viewColumn } from './decode';
import type { ColumnMeta, FileMeta } from './types';
import { TEST_MANIFEST } from '../testing/fixtures';

/** Lays columns out back to back like the bundle does, each starting on a multiple of 4 bytes. */
function pack(rows: number, spec: { name: string; dtype: ColumnMeta['dtype']; values: number[] }[]): { file: FileMeta; buffer: ArrayBuffer } {
  const size = { float32: 4, int16: 2, uint16: 2, uint8: 1, int32: 4, uint32: 4 };
  let offset = 0;
  const columns: ColumnMeta[] = spec.map((s) => {
    const col = { name: s.name, dtype: s.dtype, byteOffset: offset, length: s.values.length };
    offset += Math.ceil((s.values.length * size[s.dtype]) / 4) * 4;
    return col;
  });
  const buffer = new ArrayBuffer(offset);
  const ctor = { float32: Float32Array, int16: Int16Array, uint16: Uint16Array, uint8: Uint8Array, int32: Int32Array, uint32: Uint32Array };
  spec.forEach((s, i) => new ctor[s.dtype](buffer, (columns[i] as ColumnMeta).byteOffset, s.values.length).set(s.values));
  return { file: { name: 'x.bin', bytes: offset, sha256: '', rows, columns }, buffer };
}

const nodeSpec = (n: number, over: Record<string, number[]> = {}) =>
  [
    ['x', 'float32'], ['y', 'float32'], ['z', 'float32'], ['size', 'float32'], ['year', 'int16'], ['degree', 'uint16'],
    ['family', 'uint8'], ['kind', 'uint8'], ['yearKind', 'uint8'], ['flags', 'uint8'], ['depth', 'uint8'], ['parent', 'int32'], ['anchor', 'int32'],
  ].map(([name, dtype]) => ({ name: name as string, dtype: dtype as ColumnMeta['dtype'], values: over[name as string] ?? new Array<number>(n).fill(0) }));

describe('decodeNodes', () => {
  it('reads each column with its own dtype, including negative and fractional values', () => {
    const { file, buffer } = pack(3, nodeSpec(3, { x: [1.5, -2.25, 1000], year: [1948, -32768, 2020], parent: [-1, 0, 1], family: [0, 13, 9] }));
    const nodes = decodeNodes(file, buffer);
    expect(Array.from(nodes.x)).toEqual([1.5, -2.25, 1000]);
    expect(Array.from(nodes.year)).toEqual([1948, -32768, 2020]);
    expect(Array.from(nodes.parent)).toEqual([-1, 0, 1]);
    expect(Array.from(nodes.family)).toEqual([0, 13, 9]);
  });

  it('shares memory with the fetched buffer instead of copying it', () => {
    const { file, buffer } = pack(2, nodeSpec(2, { x: [3, 4] }));
    const nodes = decodeNodes(file, buffer);
    expect(nodes.x.buffer).toBe(buffer);
  });

  it('rejects a file whose size differs from the manifest', () => {
    const { file, buffer } = pack(2, nodeSpec(2));
    expect(() => decodeNodes({ ...file, bytes: file.bytes + 4 }, buffer)).toThrow(/expected \d+ bytes/);
  });

  it('rejects a column with the wrong row count', () => {
    const { file, buffer } = pack(2, nodeSpec(2));
    expect(() => decodeNodes({ ...file, rows: 3 }, buffer)).toThrow(/Column x: expected 3 rows/);
  });

  it('rejects a missing column', () => {
    const { file, buffer } = pack(2, nodeSpec(2).filter((c) => c.name !== 'anchor'));
    expect(() => decodeNodes(file, buffer)).toThrow(/Missing column anchor/);
  });
});

describe('viewColumn', () => {
  it('rejects an offset that is not aligned to the element size', () => {
    expect(() => viewColumn(new ArrayBuffer(16), { name: 'v', dtype: 'float32', byteOffset: 2, length: 1 })).toThrow(/multiple of 4/);
  });

  it('rejects a column that runs past the end of the file', () => {
    expect(() => viewColumn(new ArrayBuffer(8), { name: 'v', dtype: 'uint32', byteOffset: 4, length: 2 })).toThrow(/past the end/);
  });
});

describe('decodeEdges', () => {
  const spec = (pairs: number[]) => [
    { name: 'pairs', dtype: 'uint32' as const, values: pairs },
    { name: 'type', dtype: 'uint8' as const, values: [0, 7] },
    { name: 'sources', dtype: 'uint8' as const, values: [1, 3] },
    { name: 'flags', dtype: 'uint8' as const, values: [1, 0] },
  ];

  it('reads flattened pairs and per-edge columns', () => {
    const { file, buffer } = pack(2, spec([0, 1, 2, 1]));
    const e = decodeEdges(file, buffer, 3);
    expect(Array.from(e.pairs)).toEqual([0, 1, 2, 1]);
    expect(Array.from(e.type)).toEqual([0, 7]);
    expect(Array.from(e.flags)).toEqual([1, 0]);
  });

  it('rejects an endpoint beyond the node count', () => {
    const { file, buffer } = pack(2, spec([0, 1, 2, 3]));
    expect(() => decodeEdges(file, buffer, 3)).toThrow(/outside the node range/);
  });
});

describe('decodeBundle', () => {
  it('fails clearly when the manifest does not list the binary files', () => {
    expect(() => decodeBundle({ ...TEST_MANIFEST, files: [] }, new ArrayBuffer(0), new ArrayBuffer(0))).toThrow(/does not list/);
  });
});
