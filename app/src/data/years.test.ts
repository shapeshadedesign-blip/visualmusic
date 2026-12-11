import { describe, expect, it } from 'vitest';
import { TEST_MANIFEST } from '../testing/fixtures';
import { UNDATED_GENRE_YEAR, effectiveYears, histogram, histogramEdges, tToYear, visibility, yearToT } from './years';

const Z = TEST_MANIFEST.zMap;
const NO = TEST_MANIFEST.noYear;

describe('yearToT', () => {
  it('maps the ends of the era axis to 0 and 1', () => {
    expect(yearToT(500, Z)).toBe(0);
    expect(yearToT(2025, Z)).toBe(1);
  });

  it('clamps years outside the axis', () => {
    expect(yearToT(-3000, Z)).toBe(0);
    expect(yearToT(2100, Z)).toBe(1);
  });

  it('gives the pre-1900 stretch its reserved share and is continuous at 1900', () => {
    expect(yearToT(1900, Z)).toBeCloseTo(Z.preShare, 10);
    expect(yearToT(1899.999, Z)).toBeCloseTo(Z.preShare, 4);
  });

  it('is linear after 1900: ten years always cover the same distance', () => {
    const d1 = yearToT(1930, Z) - yearToT(1920, Z);
    const d2 = yearToT(2010, Z) - yearToT(2000, Z);
    expect(d1).toBeCloseTo(d2, 10);
  });

  it('agrees with the bundle formula for a pre-1900 year', () => {
    // t = preShare * ((y - floor) / (pre - floor))^2
    expect(yearToT(1200, Z)).toBeCloseTo(0.18 * (700 / 1400) ** 2, 10);
  });
});

describe('tToYear', () => {
  it('inverts yearToT across the whole axis', () => {
    for (const y of [500, 900, 1500, 1899, 1900, 1950, 1999, 2025]) expect(tToYear(yearToT(y, Z), Z)).toBeCloseTo(y, 6);
  });

  it('clamps out-of-range positions', () => {
    expect(tToYear(-1, Z)).toBe(500);
    expect(tToYear(2, Z)).toBe(2025);
  });
});

describe('effectiveYears', () => {
  const nodes = {
    // genre dated, genre undated, artist dated, artist undated with dated anchor, artist undated with undated anchor, artist with no anchor
    year: Int16Array.from([1950, NO, 1985, NO, NO, NO]),
    kind: Uint8Array.from([0, 0, 1, 1, 1, 1]),
    anchor: Int32Array.from([-1, -1, 0, 0, 1, -1]),
  };
  const eff = effectiveYears(nodes, NO);

  it('keeps a node own year', () => {
    expect(eff[0]).toBe(1950);
    expect(eff[2]).toBe(1985);
  });

  it('puts an undated genre at 1960', () => {
    expect(eff[1]).toBe(UNDATED_GENRE_YEAR);
  });

  it('puts an undated artist at its anchor genre year', () => {
    expect(eff[3]).toBe(1950);
  });

  it('falls back to 1960 for an undated artist whose anchor is also undated or missing', () => {
    expect(eff[4]).toBe(1960);
    expect(eff[5]).toBe(1960);
  });
});

describe('visibility', () => {
  it('shows nodes up to the cutoff and hides later ones', () => {
    expect(visibility(0.4, 0.5, 0.01)).toBe(1);
    expect(visibility(0.6, 0.5, 0.01)).toBe(0);
  });

  it('is exactly 1 at the cutoff and 0 one fade width later', () => {
    expect(visibility(0.5, 0.5, 0.02)).toBe(1);
    expect(visibility(0.52, 0.5, 0.02)).toBe(0);
  });

  it('fades linearly between', () => {
    expect(visibility(0.51, 0.5, 0.02)).toBeCloseTo(0.5, 10);
  });

  it('switches hard when the fade width is zero', () => {
    expect(visibility(0.5, 0.5, 0)).toBe(1);
    expect(visibility(0.5001, 0.5, 0)).toBe(0);
  });
});

describe('histogram', () => {
  const edges = histogramEdges(Z);

  it('uses coarse bins before 1900 and decades from 1900 to 2025', () => {
    expect(edges.slice(0, 6)).toEqual([500, 1000, 1500, 1700, 1800, 1900]);
    expect(edges.at(-2)).toBe(2020);
    expect(edges.at(-1)).toBe(2026);
  });

  it('counts each year in the bin that holds it, lower edge inclusive', () => {
    const bins = histogram(Float32Array.from([1899, 1900, 1909, 1910, 2025, 600]), edges);
    const count = (from: number) => bins.find((b) => b.fromYear === from)?.count;
    expect(count(1800)).toBe(1);
    expect(count(1900)).toBe(2);
    expect(count(1910)).toBe(1);
    expect(count(2020)).toBe(1);
    expect(count(500)).toBe(1);
  });

  it('counts every year inside the axis exactly once', () => {
    const years = Float32Array.from({ length: 1526 }, (_, i) => 500 + i);
    expect(histogram(years, edges).reduce((s, b) => s + b.count, 0)).toBe(years.length);
  });
});
