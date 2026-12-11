import { describe, expect, it } from 'vitest';
import { parseParams } from './params';

describe('parseParams', () => {
  it('defaults to the real bundle without debug', () => {
    expect(parseParams('')).toEqual({ debug: false, stress: null });
  });

  it('turns debug on by presence of the flag', () => {
    expect(parseParams('?debug').debug).toBe(true);
  });

  it('reads the stress size, defaulting an empty value to 100000', () => {
    expect(parseParams('?stress=250000').stress).toBe(250000);
    expect(parseParams('?stress').stress).toBe(100000);
  });

  it('ignores a stress value that is not a usable number, and caps huge ones', () => {
    expect(parseParams('?stress=abc').stress).toBeNull();
    expect(parseParams('?stress=5').stress).toBeNull();
    expect(parseParams('?stress=99999999').stress).toBe(500000);
  });
});
