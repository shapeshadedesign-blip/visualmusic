import { describe, expect, it } from 'vitest';
import { selectionEffect } from './host';

describe('selectionEffect', () => {
  it('does nothing while the albums failed to load, so only "Try again" refetches', () => {
    expect(selectionEffect('failed', 5)).toBe('ignore');
    expect(selectionEffect('failed', null)).toBe('ignore');
  });

  it('does nothing when listening is off', () => {
    expect(selectionEffect('off', 5)).toBe('ignore');
    expect(selectionEffect('off', null)).toBe('ignore');
  });

  it('starts loading on the first selection, and again while a load is already under way (the load is shared)', () => {
    expect(selectionEffect('idle', 5)).toBe('load');
    expect(selectionEffect('loading', 5)).toBe('load');
  });

  it('shows or hides the album list once the controller is ready', () => {
    expect(selectionEffect('ready', 5)).toBe('show');
    expect(selectionEffect('ready', null)).toBe('hide');
  });

  it('clears the slot when nothing is selected before the albums are ready', () => {
    expect(selectionEffect('idle', null)).toBe('clear');
    expect(selectionEffect('loading', null)).toBe('clear');
  });
});
