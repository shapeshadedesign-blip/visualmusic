import { describe, expect, it } from 'vitest';
import { buildGraph } from '../data/graph';
import type { NodeColumns, RawBundle } from '../data/types';
import { TEST_MANIFEST } from '../testing/fixtures';
import { colourDistance, oklchToSrgb, ramp, type RGB } from './color';
import { yearToT } from '../data/years';
import { BUILTIN_LENSES, LensRegistry, eraColour, eraLens, familyLens, fillColours, type Lens } from './lens';
import { LIBRARY_LENS_ID, makeLibraryLens } from './library';
import { familyPalette } from './palette';

const families = TEST_MANIFEST.families;
const nameIdx = (n: string) => families.findIndex((f) => f.name === n);

describe('family palette', () => {
  const pal = familyPalette(families);

  it('gives every pair of families a clearly different colour on a dark ground', () => {
    let worst = Infinity;
    for (let i = 0; i < pal.length; i++) for (let j = i + 1; j < pal.length; j++) worst = Math.min(worst, colourDistance(pal[i] as RGB, pal[j] as RGB));
    expect(worst).toBeGreaterThan(0.085);
  });

  it.each([
    ['Rock and punk', 'Classical and art'],
    ['Dance and club', 'Latin'],
    ['Metal', 'Sacred and functional'],
  ])('separates %s from %s, whose manifest hues are close', (a, b) => {
    const d = colourDistance(pal[nameIdx(a)] as RGB, pal[nameIdx(b)] as RGB);
    expect(d).toBeGreaterThan(0.12);
  });

  it('draws the family with no hue as grey', () => {
    const [r, g, b] = pal[nameIdx('Other')] as RGB;
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(0.05);
  });

  it('keeps every colour inside the displayable range', () => {
    for (const c of pal) for (const v of c) expect(v >= 0 && v <= 1).toBe(true);
  });

  it('falls back to the manifest hue for a family it has no override for', () => {
    const [c] = familyPalette([{ index: 0, name: 'Unknown family', hue: 200, genres: 1, artists: 1, centroid: [0, 0] }]);
    expect(Math.max(...(c as RGB)) - Math.min(...(c as RGB))).toBeGreaterThan(0.1);
  });
});

describe('colour helpers', () => {
  it('measures identical colours as zero apart', () => {
    expect(colourDistance([0.2, 0.4, 0.6], [0.2, 0.4, 0.6])).toBeCloseTo(0, 10);
  });

  it('interpolates ramp stops and clamps outside 0..1', () => {
    const stops: RGB[] = [[0, 0, 0], [1, 1, 1]];
    expect(ramp(stops, 0.5)).toEqual([0.5, 0.5, 0.5]);
    expect(ramp(stops, -1)).toEqual([0, 0, 0]);
    expect(ramp(stops, 9)).toEqual([1, 1, 1]);
  });

  it('converts OKLCH white and black to sRGB', () => {
    expect(oklchToSrgb(1, 0, 0).every((v) => Math.abs(v - 1) < 1e-3)).toBe(true);
    expect(oklchToSrgb(0, 0, 0).every((v) => Math.abs(v) < 1e-3)).toBe(true);
  });
});

function tinyGraph(years = [1700, 1975, -32768]) {
  const n = 3;
  const nodes: NodeColumns = {
    x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), size: new Float32Array(n),
    year: Int16Array.from(years), degree: new Uint16Array(n),
    family: Uint8Array.from([nameIdx('Rock and punk'), nameIdx('Pop'), nameIdx('Other')]),
    kind: Uint8Array.from([0, 0, 0]), yearKind: new Uint8Array(n), flags: new Uint8Array(n), depth: new Uint8Array(n),
    parent: new Int32Array(n).fill(-1), anchor: new Int32Array(n).fill(-1),
  };
  const raw: RawBundle = { manifest: TEST_MANIFEST, nodes, edges: { pairs: new Uint32Array(0), type: new Uint8Array(0), sources: new Uint8Array(0), flags: new Uint8Array(0) } };
  return buildGraph(raw);
}

describe('era colours', () => {
  const z = TEST_MANIFEST.zMap;
  const at = (y: number) => eraColour(yearToT(y, z), z);

  it('tells decades apart in the range where most nodes sit', () => {
    expect(colourDistance(at(1965), at(1985))).toBeGreaterThan(0.1);
    expect(colourDistance(at(1985), at(2005))).toBeGreaterThan(0.1);
  });

  it('tells medieval from modern clearly', () => {
    expect(colourDistance(at(900), at(2020))).toBeGreaterThan(0.3);
  });

  it('keeps the legend stops ascending along the timeline', () => {
    const ats = eraLens.legend(tinyGraph()).map((e) => e.at as number);
    expect([...ats].sort((a, b) => a - b)).toEqual(ats);
  });
});

describe('lenses', () => {
  const g = tinyGraph();

  it('lists the family lens first, so it is the default', () => {
    expect(BUILTIN_LENSES[0]).toBe(familyLens);
    expect(BUILTIN_LENSES.map((l) => l.id)).toEqual(['family', 'era']);
    expect(new LensRegistry().list().map((l) => l.id)).toEqual(['family', 'era']);
  });

  it('colours a node by its family under the family lens', () => {
    const pal = familyPalette(families);
    const f = familyLens.prepare(g);
    const out: RGB = [0, 0, 0];
    f(1, out);
    expect(out).toEqual(pal[nameIdx('Pop')]);
  });

  it('colours by year under the era lens: old and new nodes differ, equal years match', () => {
    const f = eraLens.prepare(g);
    const a: RGB = [0, 0, 0];
    const b: RGB = [0, 0, 0];
    f(0, a);
    f(1, b);
    expect(colourDistance(a, b)).toBeGreaterThan(0.2);
  });

  it('colours an undated genre as if it were dated 1960, the bundle rule', () => {
    const undated: RGB = [0, 0, 0];
    const dated: RGB = [0, 0, 0];
    eraLens.prepare(g)(2, undated);
    eraLens.prepare(tinyGraph([1700, 1975, 1960]))(2, dated);
    expect(undated).toEqual(dated);
  });

  it('writes opaque RGBA8 for every node, leaving no node unwritten', () => {
    const out = new Uint8Array(g.count * 4).fill(7);
    fillColours(familyLens, g, out);
    for (let i = 0; i < g.count; i++) expect(out[4 * i + 3]).toBe(255);
    expect(out[0]).toBe(Math.round((familyPalette(families)[nameIdx('Rock and punk')] as RGB)[0] * 255));
  });

  it('offers a legend entry per family under the family lens', () => {
    expect(familyLens.legend(g)).toHaveLength(families.length);
  });
});

describe('lens registry', () => {
  const extra = (id: string, label = id): Lens => ({ id, label, prepare: () => () => {}, legend: () => [] });

  it('starts with the built-in lenses and does not share its list with the constant', () => {
    const r = new LensRegistry();
    r.add(extra('library'));
    expect(BUILTIN_LENSES.map((l) => l.id)).toEqual(['family', 'era']);
    expect(r.list().map((l) => l.id)).toEqual(['family', 'era', 'library']);
  });

  it('replaces a lens that has the same id in place and keeps the order', () => {
    const r = new LensRegistry();
    r.add(extra('library', 'first'));
    r.add(extra('other'));
    r.add(extra('library', 'second'));
    expect(r.list().map((l) => l.label)).toEqual(['Genre family', 'Era', 'second', 'other']);
  });

  it('tells listeners about every change, and only real changes', () => {
    const r = new LensRegistry();
    let calls = 0;
    r.onChange(() => calls++);
    r.add(extra('library'));
    r.remove('library');
    r.remove('library');
    r.remove('nothing');
    expect(calls).toBe(2);
  });

  it('never removes the first lens, which is the fallback', () => {
    const r = new LensRegistry();
    r.remove('family');
    expect(r.list()[0]).toBe(familyLens);
    expect(r.get('era')).toBe(eraLens);
    expect(r.get('missing')).toBeUndefined();
  });

  it('draws the era legend as a ramp and the others as swatches', () => {
    expect(eraLens.legendStyle).toBe('ramp');
    expect(familyLens.legendStyle).toBeUndefined();
  });
});

describe('library lens', () => {
  const g = tinyGraph();
  const lum = (c: RGB) => c[0] + c[1] + c[2];
  const colourOf = (lens: Lens, i: number): RGB => {
    const out: RGB = [0, 0, 0];
    lens.prepare(g)(i, out);
    return out;
  };

  it('has its own id and label', () => {
    const lens = makeLibraryLens([0, 0, 0]);
    expect(lens.id).toBe(LIBRARY_LENS_ID);
    expect(lens.label).toBe('My library');
  });

  it('draws genres brighter as their share of the library grows', () => {
    const lens = makeLibraryLens([0.1, 0.9, 0]);
    expect(lum(colourOf(lens, 1))).toBeGreaterThan(lum(colourOf(lens, 0)));
  });

  it('makes nodes outside the library recede, and more so with "my library only"', () => {
    const w = [1, 0, 0];
    const normal = colourOf(makeLibraryLens(w), 1);
    const only = colourOf(makeLibraryLens(w, { libraryOnly: true }), 1);
    expect(lum(normal)).toBeLessThan(lum(colourOf(makeLibraryLens(w), 0)));
    expect(lum(only)).toBeLessThan(lum(normal));
    expect(lum(only)).toBeGreaterThan(0);
  });

  it('keeps the family hue of a node in the library, so colour still means family', () => {
    const lens = makeLibraryLens([0, 0.6, 0]);
    const pop = familyPalette(families)[nameIdx('Pop')] as RGB;
    const c = colourOf(lens, 1);
    // Same ordering of channels as the family colour, which a uniform scale or lift towards white preserves.
    const order = (v: RGB) => [0, 1, 2].sort((a, b) => v[a]! - v[b]!);
    expect(order(c)).toEqual(order(pop));
  });

  it('writes opaque colours for every node through fillColours, with weights of any length', () => {
    const out = new Uint8Array(g.count * 4).fill(7);
    fillColours(makeLibraryLens([1]), g, out);
    for (let i = 0; i < g.count; i++) expect(out[4 * i + 3]).toBe(255);
  });

  it('treats a missing, negative or NaN weight as not in the library', () => {
    const lens = makeLibraryLens([Number.NaN, -1]);
    const none = makeLibraryLens([0, 0, 0]);
    for (const i of [0, 1, 2]) expect(colourOf(lens, i)).toEqual(colourOf(none, i));
  });

  it('has a legend that names the library states, in both modes', () => {
    expect(makeLibraryLens([]).legend(g).map((e) => e.label)).toContain('Not in your library');
    expect(makeLibraryLens([], { libraryOnly: true }).legend(g).length).toBe(4);
  });
});
