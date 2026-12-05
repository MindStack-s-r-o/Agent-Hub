import { describe, it, expect } from 'vitest';
import { nextThemePref, toThemePref } from '../../src/shared/theme.js';

describe('theme pref', () => {
  it('toThemePref keeps the three valid values and reads anything else as system', () => {
    for (const v of ['system', 'light', 'dark']) expect(toThemePref(v)).toBe(v);
    for (const v of ['blue', 42, undefined, null]) expect(toThemePref(v)).toBe('system');
  });

  it('nextThemePref cycles system, light, dark', () => {
    expect(nextThemePref('system')).toBe('light');
    expect(nextThemePref('light')).toBe('dark');
    expect(nextThemePref('dark')).toBe('system');
  });
});
