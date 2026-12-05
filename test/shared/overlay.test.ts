import { describe, expect, it } from 'vitest';
import { clampToWindow, matches, nextSelectable } from '../../src/shared/overlay.js';

describe('overlay helpers', () => {
  const win = { w: 1000, h: 700 };
  it('keeps a menu inside the window', () => {
    expect(clampToWindow({ x: 10, y: 40 }, { w: 200, h: 100 }, win)).toEqual({ x: 10, y: 40 });
    expect(clampToWindow({ x: 950, y: 690 }, { w: 200, h: 100 }, win)).toEqual({ x: 796, y: 596 });
    expect(clampToWindow({ x: -5, y: 0 }, { w: 200, h: 100 }, win)).toEqual({ x: 4, y: 4 });
    expect(clampToWindow({ x: 50, y: 50 }, { w: 2000, h: 900 }, win)).toEqual({ x: 4, y: 4 });
  });
  it('filters by every word in any field, ignoring case', () => {
    expect(matches('', 'x')).toBe(true);
    expect(matches('agent hub', 'Counting', 'C:\\Repos\\Agent-Hub')).toBe(true);
    expect(matches('count hub', 'Counting', 'C:\\Repos\\Agent-Hub')).toBe(true);
    expect(matches('nope', 'Counting', null, undefined)).toBe(false);
  });
  it('moves the menu highlight over selectable rows only', () => {
    const ok = [false, true, false, true, true, false]; // header, item, separator, item, item, separator
    expect(nextSelectable(ok, -1, 'next')).toBe(1);
    expect(nextSelectable(ok, 1, 'next')).toBe(3);
    expect(nextSelectable(ok, 4, 'next')).toBe(1);
    expect(nextSelectable(ok, -1, 'prev')).toBe(4);
    expect(nextSelectable(ok, 1, 'prev')).toBe(4);
    expect(nextSelectable(ok, 3, 'first')).toBe(1);
    expect(nextSelectable(ok, 1, 'last')).toBe(4);
    expect(nextSelectable([true, false], 0, 'last')).toBe(0);
    expect(nextSelectable([false, false], -1, 'next')).toBe(-1);
  });
});
