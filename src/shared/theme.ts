export type ThemePref = 'system' | 'light' | 'dark';

const ORDER: ThemePref[] = ['system', 'light', 'dark'];

// Unknown stored or received values read as 'system'.
export const toThemePref = (v: unknown): ThemePref => ORDER.find((p) => p === v) ?? 'system';
export const nextThemePref = (p: ThemePref): ThemePref => ORDER[(ORDER.indexOf(p) + 1) % ORDER.length]!;
